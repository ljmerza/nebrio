package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.home.WordsHanging
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.isolated.WordsIsolated
import nebrio.later.WordsLater
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SessionAt
import nebrio.model.sealed.SealedLess
import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionSummary.Sealed.Network as SealedNet
import nebrio.model.wire.JsonObject
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Paired
import nebrio.screens.T0
import nebrio.screens.has
import nebrio.screens.nodes
import nebrio.screens.of
import nebrio.screens.seek
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.screens.words
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Test

/** Home's grown lists, pressed as a person would on the real screens over the real core and a made-up server. */
@OptIn(ExperimentalTestApi::class)
class FullHomeTest {
    private val kit = Kit()
    @After fun close() = kit.close()
    private val home get() = kit.app.home.home.picture.value
    private val under get() = kit.app.home.store.value.hanging
    private val lines get() = linesOf(kit.app.connections.views.value, home)
    private val rows get() = lines.flatMap { it.rows }

    private fun phone(w: Float = 360f, h: Float = 2400f, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, h), Density(1f)) { setContent { Drawn(kit) }; kit.app.home.alerts.dismissBanner(); waitForIdle(); block() }

    private fun tag(t: String) = hasTestTag(t)
    private fun SkikoComposeUiTest.count(m: SemanticsMatcher) = onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().size
    private fun SkikoComposeUiTest.tagged(t: String) = count(tag(t)) > 0
    private fun SkikoComposeUiTest.press(words: String) { waitFor("'$words' to press") { has(words) }; onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick() }
    private fun SkikoComposeUiTest.pressIn(t: String, i: Int, words: String) {
        waitFor("'$words' in $t $i") { onAllNodes(tag(t))[i].fetchSemanticsNode().let { n -> n.all().any { it.words() == words } } }
        val row = onAllNodes(tag(t))[i].fetchSemanticsNode().id
        onAllNodes((hasText(words) or hasContentDescription(words)) and hasAnyAncestor(SemanticsMatcher("row") { it.id == row }))[0].performClick()
    }
    private fun SemanticsNode.all(): List<SemanticsNode> = listOf(this) + children.flatMap { it.all() }
    private fun SkikoComposeUiTest.see(text: String) = waitFor("'$text' said") { has(text, substring = true) }
    private fun SkikoComposeUiTest.spoken() = nodes().map { it.words() }
    /** The heading of [g] with [n] beside it. */
    private fun SkikoComposeUiTest.counted(g: Group, n: Int) = onAllNodes(hasText(WordsHome.group(g)) and hasText(n.toString())).fetchSemanticsNodes().isNotEmpty()
    private fun under(id: String) = "hanging-$id"
    private fun SkikoComposeUiTest.pressRow(name: String) { waitFor("the line '$name'") { count(tag("hanging-row") and hasContentDescription(name, substring = true)) > 0 }; onAllNodes(tag("hanging-row") and hasContentDescription(name, substring = true))[0].performClick() }
    private fun SkikoComposeUiTest.rowsUnder() = onAllNodes(tag("hanging-row") and hasAnyAncestor(tag(under(FullHome.chart)))).fetchSemanticsNodes().map { it.words().substringBefore(",") }
    private fun requests(p: Paired, type: String) = p.s.requests.filter { it.s("type") == type }
    private fun answer(name: String): JsonObject = Fixtures.obj(name)
    private fun Paired.refuses(type: String, fixture: String) { val r = answer(fixture).members["refused"] as JsonObject; s.policy = { if (it.s("type") == type) FakeServer.Policy.Refuse(r) else FakeServer.Policy.Answer } }

    /** The server's whole picture made anew by [edit], as after something changed there. */
    private fun Paired.next(edit: (JsonObject) -> Unit) { s.snapshotEdit = edit; resnap() }

    private fun heron(edit: (JsonObject) -> Unit = {}): Paired = kit.pair("heron") { FullHome.edit(it); edit(it) }.also { eventually("line heard") { rows.isNotEmpty() } }

    // ---- what hangs under a session

    @Test fun `T-2_1 what works under a session is one line each under its card, folds under its number, and a restart keeps it folded`() {
        val p = heron()
        phone {
            seek("Redraw the harbour chart")
            waitFor("lines") { count(tag("hanging-row") and hasAnyAncestor(tag(under(FullHome.chart)))) == 6 }
            val said = onAllNodes(tag("hanging-row") and hasAnyAncestor(tag(under(FullHome.chart)))).fetchSemanticsNodes().map { it.words().substringBefore(",") }
            assertEquals(listOf("Check the rounding rules. Sub-agent", "Read the old exporter. Sub-agent", "Try the new parser. Isolated session", "Draw the icons again. Isolated session",
                "Shrink the pictures. Isolated session", "Write the change log. Isolated session"), said)
            press(WordsHanging.spoken(6, 1, false))
            waitFor("folded") { count(tag("hanging-row") and hasAnyAncestor(tag(under(FullHome.chart)))) == 0 }
            assertTrue(has(WordsHanging.spoken(6, 1, true)), "the number stays, and that one needs the person")
        }
        assertEquals(setOf(SessionAt(p.key, SessionId(FullHome.chart))), under.folded, "kept by the device")
    }

    @Test fun `T-2_2 the heading's number is that of the cards, a line isn't a card too, and who waits brings its starter up`() {
        heron()
        phone {
            fun group(g: Group) = kit.app.home.home.picture.value.groups.firstOrNull { it.group == g }
            waitFor("its starter came up with it") { group(Group.Waiting)?.cards?.any { it.sessionId.value == FullHome.chart } == true }
            val waiting = group(Group.Waiting)!!
            assertTrue(counted(Group.Waiting, waiting.cards.size), "as many as stand on the first level")
            assertTrue(group(Group.Working)?.cards.orEmpty().none { it.sessionId.value == FullHome.chart }, "once, and up there")
            assertFalse(onAllNodes(hasContentDescription("Draw the icons again", substring = true) and !tag("hanging-row")).fetchSemanticsNodes().isNotEmpty(), "a card as well as a line")
            see(WordsHanging.under(waiting.waitsUnder))
            press(WordsHome.group(Group.Resting))
            waitFor("folded, nothing under it asks") { !has("Letter to the ferry line", substring = true) }
        }
    }

    @Test fun `one started by another that is done leaves the list`() {
        heron()
        phone {
            seek("Redraw the harbour chart")
            val under = home.groups.flatMap { it.cards }.flatMap { it.hanging?.rows.orEmpty() }
            assertTrue(under.isNotEmpty() && under.none { "Count the unused strings" in it.line.name.text })
            assertFalse(has("Count the unused strings", substring = true), "on no level")
        }
    }

    @Test fun `T-2_4 the setting beside the order, and one session against it from its menu`() {
        val p = heron()
        phone {
            waitFor("lines") { tagged("hanging-row") }
            HomeUi.of(kit.app).sheet.value = HomeUi.Sheet.Filter
            waitFor("switch") { tagged(HomeTags.showUnder) }
            onNode(tag(HomeTags.showUnder)).performClick()
            // Who waits for the person is shown whatever the setting says.
            val onlyWhoAsks = { rowsUnder() == listOf("Try the new parser. Isolated session") }
            waitFor("off") { !under.shown }
            HomeUi.of(kit.app).sheet.value = null
            waitFor("none but who asks") { onlyWhoAsks() }
            kit.app.home.home.longPress(p.key, SessionId(FullHome.chart))
            press(WordsHanging.showHere)
            waitFor("only there") { rowsUnder().size == 6 && kit.app.home.home.picture.value.menu == null }
            assertTrue(tagged("hanging-row"))
            kit.app.home.home.longPress(p.key, SessionId(FullHome.chart))
            press(WordsHanging.hideHere)
            waitFor("none again") { onlyWhoAsks() }
        }
        assertEquals(emptyList(), p.s.requests.filter { it.s("type")!!.startsWith("session.") && it.s("type") != "session.seen" }, "a choice of this device: nothing is sent")
    }

    @Test fun `a line opens its session, a helper its page, an entry of the line the page of what waits`() {
        heron()
        phone {
            waitFor("lines") { tagged("hanging-row") }
            pressRow("Draw the icons again")
            waitFor("its session") { (kit.app.home.nav.now.value as? LastScreen.Screen.Session)?.sessionId?.value == FullHome.isolated }
            kit.app.home.nav.open(LastScreen.Screen.Home)
            waitFor("back") { tagged("hanging-row") }
            pressRow("Check the rounding rules")
            waitFor("the session of the helper") { (kit.app.home.nav.now.value as? LastScreen.Screen.Session)?.sessionId?.value == FullHome.chart }
            kit.app.home.nav.open(LastScreen.Screen.Home)
            waitFor("back") { tagged("hanging-row") }
            pressRow("Write the change log")
            waitFor("page") { tagged("waiting-page") }
        }
    }

    @Test fun `T-2_4 a server without isolated sessions has no line and no page of what waits`() {
        kit.pair("heron") { s -> FullHome.edit(s); FullHome.forgets(s, *FullHome.features.toTypedArray()); s.members.remove("sealedLine") }
        phone {
            seek("Redraw the harbour chart")
            assertFalse(tagged("home-line")); assertFalse(tagged(HomeTags.waiting))
            assertTrue(rows.isEmpty())
            kit.app.home.home.side(HomeArrangement.Side.Settings)
            waitFor("settings") { tagged("settings-side") }
        }
    }

    // ---- a card's own words

    @Test fun `T-11_4 a card says how little an isolated session reaches and when it ends, an unknown word less than usual`() {
        heron { s ->
            FullHome.session(s, FullHome.chart)["sealed"] = FullHome.sealed(125, "maker_only", "own_left_out").also { it["preset"] = jstr("While the kiln cools") }
            FullHome.session(s, FullHome.tides)["sealed"] = FullHome.sealed(9, "own_computer_only")
        }
        phone {
            seek("Redraw the harbour chart"); see("While the kiln cools"); see(WordsIsolated.reach(SealedNet.Less, SealedLess(SealedLess.Network.MakerOnly, SealedLess.Clean.OwnLeftOut, null, null)).first())
            seek("Read last year's tide tables"); see(WordsIsolated.less); see("ends in 9 min")
            kit.advance(61_000)
            see("ends in 7 min")
        }
    }

    @Test fun `T-12_8 a command that is held back waits on its card with no Allow, only Open`() {
        kit.pair("heron", sessions = listOf("spokes")) { s ->
            FullHome.knows(s, *FullHome.features.toTypedArray()); Kit.calm(s)
            val x = Fixtures.obj("session_changed~allow-blocked").o("session"); x["name"] = jobj("text" to FullHome.text("Held back"), "source" to jstr("person"))
            s.a("sessions").items.add(x)
        }
        phone {
            seek("Held back")
            val card = kit.app.home.home.picture.value.groups.flatMap { it.cards }.first { it.title.text == "Held back" }
            assertEquals(Group.Waiting, card.group)
            assertFalse(has(Kit.allowWords), spoken().joinToString(" | "))
        }
    }

    // ---- what waits to go

    private fun SkikoComposeUiTest.openWaiting() {
        waitFor("way in") { runCatching { onNode(tag("home-list")).performScrollToNode(tag(HomeTags.waiting)) }; tagged(HomeTags.waiting) }
        onNode(tag(HomeTags.waiting)).performClick()
        waitFor("page") { tagged("waiting-page") }
    }

    @Test fun `N-3_3 T-1_2 the page of what waits has the line first, then what is set for later, and Back leads home`() {
        heron(FullHome::later)
        phone {
            openWaiting()
            waitFor("rows") { count(tag("line-row")) == 2 && count(tag("later-row")) == 2 }
            see(WordsIsolated.lineTitle); see("3 running"); see(WordsIsolated.waits(1)); see(WordsIsolated.waits(2))
            see("On a copy of /home/owner/moorings, for 30 minutes at most"); see("In /home/owner/moorings itself, for 30 minutes at most")
            see(WordsHomeFrame.laterTitle)
            press(nebrio.home.WordsHomeFrame.iconBack)
            waitFor("home") { !tagged("waiting-page") && tagged("home-list") }
        }
    }

    @Test fun `what is set for later is sent now, paused, started again, changed and taken away from its own line`() {
        val p = heron(FullHome::later)
        phone {
            openWaiting()
            waitFor("rows") { count(tag("later-row")) == 2 }
            val id = "sch-w"; fun row() = onAllNodes(tag("later-row")).fetchSemanticsNodes().indexOfFirst { n -> n.all().any { "Count the voices" in it.words() } }
            fun ready() = waitFor("not on its way") { !has(nebrio.home.WordsAlerts.onItsWay) && row() >= 0 }
            pressIn("later-row", row(), nebrio.later.WordsLater.runNow); waitFor("sent now") { requests(p, "schedule.run_now").singleOrNull()?.s("scheduleId") == id }; ready()
            pressIn("later-row", row(), nebrio.home.WordsHomeFrame.iconMore); pressIn("later-row", row(), nebrio.later.WordsLater.pause); waitFor("paused") { requests(p, "schedule.pause").size == 1 }; ready()
            p.next { snap -> FullHome.edit(snap); FullHome.later(snap); (snap.members["schedules"] as nebrio.model.wire.JsonArray).items.forEach { (it as JsonObject)["paused"] = nebrio.testing.jbool(true) } }
            see(nebrio.later.WordsLater.startAgain); pressIn("later-row", row(), nebrio.later.WordsLater.startAgain); waitFor("goes again") { requests(p, "schedule.pause").size == 2 }; ready()
            pressIn("later-row", row(), nebrio.later.WordsLater.remove); see(nebrio.later.WordsLater.removeAsk); assertEquals(0, requests(p, "schedule.remove").size, "asked first")
            (hasText(nebrio.later.WordsLater.remove) and hasClickAction()).let { m -> onAllNodes(m).let { it[it.fetchSemanticsNodes().size - 1].performClick() } }; waitFor("taken away") { requests(p, "schedule.remove").singleOrNull()?.s("scheduleId") == id }; ready()
            pressIn("later-row", row(), nebrio.later.WordsLater.change); waitFor("its form") { has(nebrio.later.WordsLater.changeTitle) }
            assertEquals(0, requests(p, "schedule.put").size, "opening it sends nothing")
        }
    }

    @Test fun `T-1_3 one is taken out with one press, once, and goes from the list and from under its card`() {
        val p = heron()
        phone {
            openWaiting()
            waitFor("rows") { count(tag("line-row")) == 2 }
            pressIn("line-row", 0, WordsIsolated.takeOut)
            // Said at once, and not offered again; the server's word of its line takes it away.
            see(WordsIsolated.takenOut)
            waitFor("offered once") { count(tag("line-out")) == 1 }
            p.live.event(jobj("type" to jstr("sealed_line_changed"), "line" to FullHome.line(FullHome.waiting("wait-2", 1, "Update the readme", jobj("kind" to jstr("computer")), onCopy = false))))
            waitFor("gone") { count(tag("line-row")) == 1 }
            assertEquals(listOf("wait-1"), requests(p, "sealed.line.remove").map { it.s("waitId") })
            press(nebrio.home.WordsHomeFrame.iconBack)
            waitFor("home") { tagged("hanging-row") }
            assertFalse(has("Write the change log", substring = true))
        }
    }

    @Test fun `one that began meanwhile or is being started is said so and stays`() {
        val p = heron()
        phone {
            openWaiting()
            fun take() { waitFor("row") { tagged("line-out") }; onAllNodes(tag("line-out"))[0].performClick() }
            p.refuses("sealed.line.remove", "sealed.line.remove.answer~busy"); take()
            see("It is being started at this moment.")
            assertEquals(2, count(tag("line-row")))
        }
    }

    @Test fun `T-1_7 being started offers nothing to press but its session, what couldn't start says why and is taken away`() {
        val p = heron { s -> s["sealedLine"] = FullHome.line(
            FullHome.waiting("w-1", 1, "Write the change log", FullHome.by(FullHome.chart), jobj("kind" to jstr("starting"), "since" to jnum(T0))),
            FullHome.waiting("w-2", null, "Nebrio: your owner approved this", FullHome.by(FullHome.chart), jobj("kind" to jstr("could_not_start"), "why" to jstr("folder_gone"), "says" to jstr("/x/pump no longer exists."), "at" to jnum(T0))),
            FullHome.waiting("w-3", null, "Of a newer server", jobj("kind" to jstr("computer")), jobj("kind" to jstr("thawing")))) }
        phone {
            openWaiting()
            waitFor("rows") { count(tag("line-row")) == 3 }
            assertEquals(2, count(tag("line-out")), "what is being started can't be taken out")
            see(WordsIsolated.beginning); see("/x/pump no longer exists."); see(WordsIsolated.lineUnknown)
            onAllNodes(tag("line-out"))[0].performClick()
            see(WordsIsolated.takenOut)
            assertEquals(listOf("w-2"), requests(p, "sealed.line.remove").map { it.s("waitId") })
        }
    }

    @Test fun `the server's word of its line is taken at once, and an empty line leaves no way in from the list`() {
        val p = heron()
        phone {
            openWaiting()
            waitFor("two") { count(tag("line-row")) == 2 }
            p.live.event(jobj("type" to jstr("sealed_line_changed"), "line" to FullHome.line(running = 0)))
            waitFor("nothing") { count(tag("line-row")) == 0 && has(WordsLater.nothing) }
            press(nebrio.home.WordsHomeFrame.iconBack)
            waitFor("no way in") { tagged("home-list") && !tagged(HomeTags.waiting) }
            kit.app.home.home.side(HomeArrangement.Side.Settings)
            waitFor("still in the settings") { tagged(HomeTags.waiting) }
        }
    }

    @Test fun `T-7_1 with all servers the one that is away is named, the rest is shown`() {
        val heron = heron()
        val away = kit.pair("vestry-mac") { FullHome.edit(it) }
        eventually("both lines") { rows.size == 4 }
        away.g.refuse(); away.live.drop()
        kit.w.until("away", 120_000) { kit.app.connections.views.value.count { it.live } == 1 }
        phone {
            kit.app.home.nav.openWaiting(null)
            waitFor("rows") { tagged("line-row") }
            see("vestry-mac")
            assertTrue(lines.any { it.server == heron.key && it.name == "heron" })
        }
    }

    // ---- the word before an isolated session's end

    @Test fun `T-8_1 T-12_3 the word before the end comes once as a banner, two presses give the time once, and it says to when`() {
        val p = kit.pair("heron") { FullHome.edit(it) }
        val held = p.s.holdBack { it.s("type") == "sealed.more_time" }
        phone {
            p.next(FullHome::editTold)
            waitFor("banner") { tagged("more-time") }
            see("Sort the apple photos by variety"); see("It was told to wrap up.")
            assertTrue(has(WordsIsolated.moreTime(15)))
            val arrival = kit.app.home.alerts.banner.value!!.notification.opens
            onNode(tag("more-time")).performClick()
            waitFor("on its way") { !tagged("more-time") }
            kit.app.home.alerts.moreTime(arrival)
            waitForIdle()
            assertEquals(1, requests(p, "sealed.more_time").size)
            held.let()
            p.next(FullHome::editTold)
            Thread.sleep(200); waitForIdle()
            assertFalse(tagged("more-time"), "told once for that end")
        }
    }

    @Test fun `what the server refuses is said in the banner's place and not offered again`() {
        val p = kit.pair("heron") { FullHome.edit(it) }
        for ((fixture, words) in listOf("no-more" to "It has had 240 minutes, the most there is.", "given-already" to "No time was added: its end has changed since you looked.", "ended" to "It has ended. What it left is kept.")) p.run {
            refuses("sealed.more_time", "sealed.more_time.answer~$fixture")
            phone {
                // More time was given before, so that end's word is gone; and a banner put away keeps its kind away for thirty seconds.
                next(FullHome::edit); waitFor("nothing told") { kit.app.home.alerts.notifications.value.none { it.id.startsWith("end|") } }
                Thread.sleep(200); kit.advance(31_000)
                next { FullHome.editTold(it); FullHome.session(it, FullHome.told).o("sealed")["endToldAt"] = jnum(T0 + fixture.length) }
                waitFor("banner") { tagged("more-time") }
                onNode(tag("more-time")).performClick()
                see(words)
                assertFalse(tagged("more-time"))
                kit.app.home.alerts.dismissBanner()
                waitFor("away") { !tagged("banner") }
            }
        }
    }

    @Test fun `less than fifteen minutes to give says how many, none gives no button`() {
        val p = kit.pair("heron") { FullHome.edit(it) }
        fun told(at: Long, more: Int?) = p.next { FullHome.editTold(it); FullHome.session(it, FullHome.told)["sealed"] = FullHome.sealed(9, more = more).also { s -> s["endToldAt"] = jnum(at) } }
        phone {
            told(T0 + 1, 5)
            waitFor("five") { has(WordsIsolated.moreTime(5)) }
            kit.app.home.alerts.dismissBanner()
            p.next(FullHome::edit); Thread.sleep(200)
            kit.advance(31_000)
            told(T0 + 2, 0)
            waitFor("no button") { tagged("banner") && !tagged("more-time") }
            kit.app.home.alerts.dismissBanner()
        }
    }

    @Test fun `a press on the word before the end opens its session`() {
        val p = kit.pair("heron") { FullHome.edit(it) }
        phone {
            p.next(FullHome::editTold)
            waitFor("banner") { tagged("more-time") }
            press("Sort the apple photos by variety")
            waitFor("its session") { (kit.app.home.nav.now.value as? LastScreen.Screen.Session)?.sessionId?.value == FullHome.told }
        }
    }
}
