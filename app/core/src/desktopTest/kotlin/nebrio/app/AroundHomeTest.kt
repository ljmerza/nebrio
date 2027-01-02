package nebrio.app

import nebrio.home.FindWord
import nebrio.home.MenuItem
import nebrio.home.NoticeAction
import nebrio.home.NoticeCard
import nebrio.home.WordsHolds
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.testing.Bed
import nebrio.manage.testing.installedBefore
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryDevice
import nebrio.platform.SystemHold
import nebrio.talk.SessionOn
import nebrio.talk.SessionSheet
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Home, its frame and its cards, and the pages that open from them. On the whole [App].
 */
class AroundHomeTest {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private val tariffs = SessionId("e0a3f5c2-tariffs")
    private fun Bed.cards() = home.home.picture.value.groups.flatMap { it.cards }
    private fun desktop() = Bed(world = World(app = installedBefore(), device = InMemoryDevice(desktop = true)))

    // ---- the frame and the list

    @Test fun `Home's picture carries the facts its frame needs - servers, how each is reached, which are shown, together, narrowing, swipes, agents`() {
        Bed().use { b ->
            eventually("framed") { b.home.home.picture.value.frame.servers.size == 1 }
            val (_, k2) = b.another("vestry-mac")
            eventually("both") { b.home.home.picture.value.frame.servers.size == 2 && b.home.home.picture.value.frame.servers.all { it.live } }
            var f = b.home.home.picture.value.frame
            assertEquals(listOf("attic-box", "vestry-mac"), f.servers.map { it.name })
            assertEquals(listOf(b.key, k2), f.servers.map { it.key })
            assertTrue("how it is reached", f.servers.all { !it.reached.isNullOrBlank() })
            assertEquals("one shown", 1, f.servers.count { it.onScreen })
            assertEquals("the one chosen", f.servers.map { it.chosen }, f.servers.map { it.onScreen })
            assertFalse(f.together)
            assertEquals(setOf(AgentKind.ClaudeCode, AgentKind.Codex), f.servers.first().agents.toSet())
            b.home.servers.chooseAll()
            eventually("together") { b.home.home.picture.value.frame.together }
            f = b.home.home.picture.value.frame
            assertEquals(listOf(true, true), f.servers.map { it.onScreen })
            b.home.home.take(FindWord(FindWord.Kind.Project, "choirbook", "choirbook")); b.home.home.swipes(nebrio.model.device.SwipeAction.MarkRead, nebrio.model.device.SwipeAction.Open)
            eventually("narrowing and swipes") { b.home.home.picture.value.frame.let { it.narrow.projects == setOf("choirbook") && it.swipeLeft == nebrio.model.device.SwipeAction.MarkRead && it.swipeRight == nebrio.model.device.SwipeAction.Open } }
            b.g.refuse(); b.live.drop()
            eventually("attic-box away in the frame") { b.home.home.picture.value.frame.servers.first { it.key == b.key }.let { !it.live && it.reached == null } }
        }
    }

    @Test fun `one field narrows both pages, by whole words that stay, and by what is typed`() {
        Bed().use { b ->
            fun pic() = b.home.home.picture.value
            fun word(k: FindWord.Kind, key: String) = FindWord(k, key, key)
            eventually("cards") { b.cards().size == 7 }
            // A whole word is offered while typing, and stands in the field once taken.
            b.home.home.find("gar")
            eventually("offered") { pic().finding.offers.any { it.kind == FindWord.Kind.Project && it.key == "garden" } }
            b.home.home.take(pic().finding.offers.first { it.key == "garden" })
            eventually("narrowed") { b.cards().map { it.project } == listOf("garden") && pic().finding.words.isNotEmpty() && pic().finding.typed.isEmpty() }
            assertEquals("" to listOf("garden"), pic().finding.typed to pic().finding.words.map { it.label })
            // What a narrowing hides is counted; whose turn is the person's isn't hidden at all.
            val hidden = 7 - 1 - pic().elsewhere.size
            assertTrue(pic().elsewhere.isNotEmpty() && pic().elsewhere.all { it.group == Group.Waiting && it.elsewhere!!.contains(it.project) })
            assertEquals(WordsHome.othersHidden(hidden), pic().finding.others)
            // A second project takes the first one's place: nothing lies in two.
            b.home.home.take(word(FindWord.Kind.Project, "spokes")); eventually("the other") { b.cards().map { it.project }.toSet() == setOf("spokes") }
            b.home.home.widen(); eventually("all") { b.cards().size == 7 && pic().finding.empty && pic().finding.others == null }
            // An agent, as a whole word; and one that is typed and kept.
            b.home.home.take(word(FindWord.Kind.Agent, "codex")); eventually("by agent") { b.cards().size < 7 }; val codex = b.cards().size
            b.home.home.find("zzz"); eventually("nothing") { b.cards().isEmpty() && pic().empty == WordsHome.nothingMatches }
            b.home.home.keep(); eventually("kept") { pic().finding.words.map { it.kind } == listOf(FindWord.Kind.Agent, FindWord.Kind.Words) && pic().finding.typed.isEmpty() }
            b.home.home.takeOut(pic().finding.words.last()); eventually("without it") { b.cards().size == codex }; b.home.home.widen()
            // The ended ones have the same field.
            b.answer("history.page") { _ -> b.ok("history.page.answer").copyDeep().also { o ->
                val day = (o.a("days").items[0] as JsonObject)
                val item = (day.a("items").items[0] as JsonObject).copyDeep()
                item.members["sessionId"] = jstr("aaaa1111-old"); item.members["project"] = jobj("folder" to jstr("/home/priya/code/garden"), "name" to jstr("garden"))
                day.a("items").items.add(item)
            } }
            fun ended() = pic().ended?.parts?.flatMap { it.items }.orEmpty()
            b.home.home.side(HomeArrangement.Side.Ended)
            eventually("ended") { ended().size == 3 }
            assertEquals(setOf("bookbus", "garden"), ended().map { it.project }.toSet())
            b.home.home.take(word(FindWord.Kind.Project, "garden"))
            eventually("only garden") { ended().map { it.project } == listOf("garden") }
            b.home.home.find("typed only")
            b.restart()
            eventually("the word is kept, what was only typed isn't") { pic().finding.let { it.typed.isEmpty() && it.words.map { w -> w.key } == listOf("garden") } }
            b.home.home.takeOut(pic().finding.words.single())
            eventually("cleared") { pic().finding.empty }
        }
    }

    @Test fun `one that ends stands on the page of the ended ones, whether it is open meanwhile or opened again`() {
        Bed().use { b ->
            eventually("cards") { b.cards().size == 7 }
            val over = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
            b.answer("history.page") { _ -> b.ok("history.page.answer").copyDeep().also { o ->
                val day = o.a("days").items[0] as JsonObject; val item = day.a("items").items[0] as JsonObject
                o.members["reachedStart"] = nebrio.testing.jbool(true); o.a("days").items.subList(1, o.a("days").items.size).clear()
                for (id in over) day.a("items").items.add(item.copyDeep().also { it.members["sessionId"] = jstr(id) })
            } }
            fun ended() = b.home.home.picture.value.ended?.parts?.flatMap { it.items }.orEmpty().map { it.sessionId }
            fun ends(id: SessionId) { over += id.value; b.live.event(jobj("type" to jstr("session_gone"), "sessionId" to jstr(id.value), "why" to jstr("ended"))) }
            b.home.home.side(HomeArrangement.Side.Ended); eventually("the page") { ended().size == 2 }
            val (first, second) = b.app.connections.view(b.key)!!.value.picture!!.sessions.keys.toList()
            ends(first); eventually("there while the page is open") { ended().size == 3 && first in ended() }
            b.home.home.side(HomeArrangement.Side.Live); ends(second)
            b.home.home.side(HomeArrangement.Side.Ended); eventually("there once it is opened again") { ended().let { it.size == 4 && second in it } }
        }
    }

    @Test fun `told when the system holds notifications back or will cut the connection, with the way to mend it`() {
        Bed().use { b ->
            eventually("cards") { b.cards().size == 7 }
            assertTrue(b.home.home.picture.value.notices.none { it.kind == NoticeCard.Kind.SystemHold })
            b.p.notifications.holdsFlow.value = setOf(SystemHold.NotificationsHeld, SystemHold.BatterySaving)
            eventually("told") { b.home.home.picture.value.notices.count { it.kind == NoticeCard.Kind.SystemHold } == 2 }
            val held = b.home.home.picture.value.notices.first { it.kind == NoticeCard.Kind.SystemHold && it.title == WordsHolds.title(SystemHold.NotificationsHeld) }
            assertEquals(listOf(WordsHolds.line(SystemHold.NotificationsHeld, desktop = false)), held.lines)
            assertFalse("can't be put away while true", held.canPutAway)
            val a = held.actions.single()
            assertEquals(NoticeAction.Does.MendInSystem, a.does); assertEquals(SystemHold.NotificationsHeld, a.hold)
            b.home.home.act(held, a)
            assertEquals(listOf(SystemHold.NotificationsHeld), b.p.notifications.mendOpened)
            // Settings say the same, in the same words.
            val settings = b.app.settings()
            eventually("in settings") { settings.picture.value.holds.size == 2 }
            assertEquals(WordsHolds.line(SystemHold.BatterySaving, desktop = false), settings.picture.value.holds.first { it.hold == SystemHold.BatterySaving }.line)
            settings.mend(SystemHold.BatterySaving)
            assertEquals(SystemHold.BatterySaving, b.p.notifications.mendOpened.last())
            // Staying connected switched off: the battery saving no longer matters.
            b.home.choices.set(b.home.choices.prefs.value.copy(holdsLine = false))
            eventually("battery gone") { b.home.home.picture.value.notices.count { it.kind == NoticeCard.Kind.SystemHold } == 1 }
            // Mended: the warning goes promptly.
            b.p.notifications.holdsFlow.value = emptySet()
            eventually("gone") { b.home.home.picture.value.notices.none { it.kind == NoticeCard.Kind.SystemHold } }
            eventually("gone in settings") { settings.picture.value.holds.isEmpty() }
        }
    }

    // ---- a card

    @Test fun `the card's menu items are whole, each with its value and what it opens, and one place opens a session on each`() {
        Bed().use { b ->
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            b.home.home.longPress(b.key, choirbook)
            eventually("the menu") { b.home.home.picture.value.menu != null }
            val items = b.home.home.picture.value.menu!!.items
            fun item(d: MenuItem.Does) = items.first { it.does == d }
            assertEquals("Opus 5.5", item(MenuItem.Does.Model).value); assertEquals(SessionOn.Model, item(MenuItem.Does.Model).opens)
            assertEquals("high", item(MenuItem.Does.Effort).value); assertEquals(SessionOn.Effort, item(MenuItem.Does.Effort).opens)
            assertEquals(WordsHome.freedom(nebrio.model.accounts.Caution.Ask), item(MenuItem.Does.HowFreely).value); assertEquals(SessionOn.Freedom, item(MenuItem.Does.HowFreely).opens)
            assertEquals(WordsHomeFrame.rules, item(MenuItem.Does.Rules).label); assertEquals(SessionOn.Rules, item(MenuItem.Does.Rules).opens)
            assertEquals(SessionOn.ToolServers, item(MenuItem.Does.ToolServers).opens)
            assertNull("renaming opens nothing of the session", item(MenuItem.Does.Rename).opens)
            // All a swipe can be set to is here too, for whoever has no finger on it; a turn is stopped while there is one.
            assertTrue(item(MenuItem.Does.StopTurn).available)
            val still = b.home.home.picture.value.groups.first { it.group == nebrio.model.sessions.Group.Resting }.cards.first()
            b.home.home.longPress(b.key, still.sessionId); eventually("the other's menu") { b.home.home.picture.value.menu?.sessionId == still.sessionId }
            assertTrue(b.home.home.picture.value.menu!!.items.none { it.does == MenuItem.Does.StopTurn })
            b.home.home.longPress(b.key, choirbook); eventually("its own menu again") { b.home.home.picture.value.menu?.sessionId == choirbook }
            b.home.home.choose(item(MenuItem.Does.Rules))
            val sc = b.app.session(b.key, choirbook)
            eventually("on its rules") { b.app.screen.value == LastScreen.Screen.Session(b.key, choirbook) && sc.picture.value.rules.status.open }
            eventually("read") { b.requestsOf("session.rules").isNotEmpty() }
            // One place for all: Home's, and the session screen's own.
            b.home.home.openOn(b.key, spokes, SessionOn.Effort)
            val l = b.app.session(b.key, spokes)
            eventually("spokes on its effort") { b.app.screen.value == LastScreen.Screen.Session(b.key, spokes) && l.picture.value.sheet == SessionSheet.Effort }
            l.openOn(SessionOn.ToolServers)
            eventually("its MCP servers") { l.picture.value.toolServers.status.open }
            b.app.talk.opener.open(b.key, choirbook, SessionOn.Freedom)
            eventually("choirbook on how freely") { b.app.screen.value == LastScreen.Screen.Session(b.key, choirbook) && sc.picture.value.sheet == SessionSheet.Freedom }
        }
    }

    @Test fun `Home's menu opens a session on its model, its effort, or how freely it acts`() {
        Bed().use { b ->
            eventually("cards") { b.cards().size == 7 }
            for ((does, sheet) in listOf(MenuItem.Does.Model to SessionSheet.Model, MenuItem.Does.Effort to SessionSheet.Effort, MenuItem.Does.HowFreely to SessionSheet.Freedom)) {
                b.home.nav.open(LastScreen.Screen.Home)
                b.home.home.longPress(b.key, choirbook)
                eventually("menu") { b.home.home.picture.value.menu != null }
                val item = b.home.home.picture.value.menu!!.items.first { it.does == does }
                assertTrue(item.available)
                b.home.home.choose(item)
                eventually("the session") { b.home.nav.now.value == LastScreen.Screen.Session(b.key, choirbook) }
                val sc = b.app.session(b.key, choirbook)
                eventually("on its $sheet") { sc.picture.value.sheet == sheet }
                if (sheet == SessionSheet.Model) eventually("models read") { sc.picture.value.changes.models?.models?.isNotEmpty() == true }
                sc.closeSheet()
                eventually("closed") { sc.picture.value.sheet == null }
            }
            // Only watched: model and freedom are the terminal's; the menu says why.
            b.home.home.longPress(b.key, tariffs)
            eventually("menu") { b.home.home.picture.value.menu?.sessionId == tariffs }
            assertEquals(WordsHome.atTerminalOnly, b.home.home.picture.value.menu!!.items.first { it.does == MenuItem.Does.Model }.why)
        }
    }

    @Test fun `the desktop's card allows only beside the whole - SAFETY means it so, the card says why and where, and the session allows it`() {
        desktop().use { b ->
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            val card = b.home.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId == choirbook }
            assertNull("cut and a secret hidden: no Allow on the desktop's card (CS-32)", card.ask!!.allow)
            assertEquals(WordsHome.allowWhereWhole, card.ask.allowWhy)
            assertNotNull(card.ask.refuse)
            // Where it is seen whole, it is allowed.
            val sc = b.app.session(b.key, choirbook)
            eventually("asks") { sc.picture.value.asks.cards.isNotEmpty() }
            val ask = sc.picture.value.asks.cards.first { it.id.value == "asked-7b" }
            assertTrue("the session's Allow", ask.buttons.first { it.kind == nebrio.model.asks.AnswerKind.AllowOnce }.offer.can)
            assertTrue(ask.action!!.whole)
            sc.asks.allowOnce(ask.id)
            eventually("sent") { b.requestsOf("ask.answer").any { it.s("askId") == "asked-7b" && (it.members["reply"] as? JsonObject)?.s("kind") == "allow_once" } }
        }
        Bed().use { b ->
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            val card = b.home.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId == choirbook }
            assertNotNull("the phone's card allows it (shown cut, but the whole is one tap away)", card.ask!!.allow)
            assertNull(card.ask.allowWhy)
        }
    }

    // ---- a server's page and the connection log

    @Test fun `the server's page lists its agents, and each leads to its accounts`() {
        Bed().use { b ->
            b.home.servers.openPage(b.key)
            eventually("page") { b.home.servers.picture.value.page?.agents?.isNotEmpty() == true }
            val agents = b.home.servers.picture.value.page!!.agents
            assertEquals(listOf(AgentKind.ClaudeCode, AgentKind.Codex), agents.map { it.agent })
            b.home.servers.openAgent(b.key, AgentKind.Codex)
            eventually("its account") { b.app.screen.value == LastScreen.Screen.Accounts(b.key, AgentKind.Codex) }
        }
    }

    @Test fun `the server's page names its connection log once`() {
        Bed().use { b ->
            b.home.servers.openPage(b.key)
            eventually("page") { b.home.servers.picture.value.page != null }
            val page = b.home.servers.picture.value.page!!
            assertNotNull(page.connectionLog)
            assertTrue("the row only", page.actions.none { it.does == NoticeAction.Does.ConnectionLog })
            b.g.refuse(); b.live.drop()
            eventually("away") { b.home.servers.picture.value.page?.actions?.any { it.does == NoticeAction.Does.TryNow } == true }
            assertTrue(b.home.servers.picture.value.page!!.actions.none { it.does == NoticeAction.Does.ConnectionLog })
        }
    }

    @Test fun `the connection log is a screen of its own - Back is the navigator's, and it comes back with the app`() {
        Bed().use { b ->
            b.home.servers.openPage(b.key)
            eventually("page") { b.app.screen.value == LastScreen.Screen.ServerPage(b.key) }
            b.home.servers.openLog(b.key)
            eventually("the log's screen") { b.app.screen.value == LastScreen.Screen.ConnectionLog(b.key) && b.home.servers.picture.value.log?.server == b.key }
            assertTrue(b.home.nav.back())
            eventually("back on the page, the log gone") { b.app.screen.value == LastScreen.Screen.ServerPage(b.key) && b.home.servers.picture.value.log == null }
            b.home.servers.openLog(null)
            eventually("all servers' log") { b.app.screen.value == LastScreen.Screen.ConnectionLog() && b.home.servers.picture.value.log.let { it != null && it.server == null } }
            b.home.servers.closeLog()
            eventually("closed by the navigator") { b.app.screen.value == LastScreen.Screen.ServerPage(b.key) && b.home.servers.picture.value.log == null }
            b.home.servers.openLog(b.key)
            b.home.nav.leftApp()
            b.restart()
            eventually("came back on that one's log") { b.app.screen.value == LastScreen.Screen.ConnectionLog(b.key) && b.home.servers.picture.value.log?.server == b.key }
        }
    }
}
