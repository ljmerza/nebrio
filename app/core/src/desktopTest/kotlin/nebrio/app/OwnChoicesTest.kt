package nebrio.app

import nebrio.home.WordsHome
import nebrio.manage.BandPart
import nebrio.manage.DesktopKey
import nebrio.manage.EnterKey
import nebrio.manage.TextSize
import nebrio.manage.WordsChoices
import nebrio.manage.WordsFont
import nebrio.manage.testing.Bed
import nebrio.manage.testing.installedBefore
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.platform.InMemoryDevice
import nebrio.platform.KeptOutOfBackups
import nebrio.talk.EnterResult
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * How a person sets the app up for themselves: how it looks and answers the keys, their prompts and their swipes. Every
 * choice counts at once and is still there after a restart. On the whole [App].
 */
class OwnChoicesTest {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private val garden = SessionId("99c0ffee-garden")
    private fun Bed.cards() = home.home.picture.value.groups.flatMap { it.cards }
    private fun Bed.sent(): List<String> = requestsOf("message.send").mapNotNull { it.s("text") }
    private fun desktop() = Bed(world = World(app = installedBefore(), device = InMemoryDevice(desktop = true)))

    @Test fun `the page of one's own choices - what is chosen holds on every screen in the same moment, and at the next start`() {
        Bed().use { b ->
            val c = b.app.personalChoices()
            val p = c.picture.value
            assertEquals(WordsChoices.title, p.title)
            assertEquals(listOf(TextSize.System, TextSize.Small, TextSize.Medium, TextSize.Large), p.textSizes.map { it.value })
            assertTrue(p.textSizes.first { it.value == TextSize.System }.chosen)
            assertEquals(listOf(WordsFont.Jakarta, WordsFont.Atkinson, WordsFont.Noto), p.fonts.map { it.value })
            assertEquals(WordsChoices.codeStays, p.codeNote)
            assertNull("a phone has no desktop part", p.desktop)
            assertNull(b.app.personal.value.textScale)
            // Text and font: at once, for every screen.
            c.textSize(TextSize.Large); c.font(WordsFont.Noto)
            eventually("taken") { b.app.personal.value.textSize == TextSize.Large && b.app.personal.value.font == WordsFont.Noto }
            assertEquals(1.2f, b.app.personal.value.textScale!!, 0.001f)
            eventually("shown chosen") { c.picture.value.fonts.first { it.chosen }.value == WordsFont.Noto }

            // Enter: a new line on a phone unless chosen; the box says what it does and what the other way is.
            val sc = b.app.session(b.key, choirbook)
            eventually("the box knows") { sc.picture.value.box.enter.enterDoes.isNotEmpty() && !sc.picture.value.box.enter.sends }
            assertEquals(WordsChoices.enterDoes(EnterKey.NewLine), sc.picture.value.box.enter.enterDoes)
            assertEquals(WordsChoices.otherWay(EnterKey.NewLine, desktop = false), sc.picture.value.box.enter.otherWay)
            sc.box.type("hello")
            assertEquals(EnterResult.NewLine, sc.box.enter(other = false))
            c.enter(EnterKey.Sends)
            eventually("at once in the open box") { sc.picture.value.box.enter.sends }
            assertEquals(WordsChoices.otherWay(EnterKey.Sends, desktop = false), sc.picture.value.box.enter.otherWay)
            assertEquals(EnterResult.NewLine, sc.box.enter(other = true))
            never("nothing sent by the other way") { b.sent().contains("hello") }
            assertEquals(EnterResult.Sent, sc.box.enter(other = false))
            eventually("sent by Enter") { b.sent().contains("hello") }

            // The line at the top: what it shows, in the chosen order, worded as the bar words it.
            // What it has used is read on its own: the band has the memory once that reading is in.
            sc.changes.refreshUse()
            eventually("the band, with the memory read") { sc.picture.value.header.band.any { it.part == BandPart.Memory } }
            assertEquals(listOf(BandPart.State, BandPart.Model, BandPart.Effort, BandPart.Freedom, BandPart.Memory), sc.picture.value.header.band.map { it.part })
            assertEquals(Words.memoryShare(58, true), sc.picture.value.header.band.last().value)
            val modelItem = sc.picture.value.header.band.first { it.part == BandPart.Model }
            assertEquals(WordsTalkFrame.band(BandPart.Model), modelItem.label); assertEquals("Opus 5.5", modelItem.value)
            assertEquals(BandPart.entries.toSet(), c.picture.value.band.map { it.part }.toSet())
            c.showInBand(BandPart.Project, true)
            repeat(5) { c.moveInBand(BandPart.Project, earlier = true) }
            c.showInBand(BandPart.Effort, false)
            eventually("rearranged at once") { sc.picture.value.header.band.map { it.part } == listOf(BandPart.Project, BandPart.State, BandPart.Model, BandPart.Freedom, BandPart.Memory) }
            assertEquals("choirbook", sc.picture.value.header.band.first().value)
            // The choices' own picture is made apart from the session's: waited for by itself.
            eventually("first on the page too") { !c.picture.value.band.first { it.part == BandPart.Project }.canEarlier }

            // Kept where the device's own choices are kept, and not in backups.
            assertTrue(b.p.files.list().contains("manage-choices.json"))
            assertTrue(KeptOutOfBackups.file("manage-choices.json"))
            b.restart()
            val again = b.app.personal.value
            assertEquals(TextSize.Large, again.textSize); assertEquals(WordsFont.Noto, again.font); assertEquals(EnterKey.Sends, again.enter)
            assertEquals(listOf(BandPart.Project, BandPart.State, BandPart.Model, BandPart.Freedom, BandPart.Memory), again.band)
            // A font only a newer server knows reads as Plus Jakarta Sans, and the rest is kept.
            val kept = String(b.p.files.read("manage-choices.json")!!)
            assertTrue(kept.contains("\"Noto\"")); b.p.files.write("manage-choices.json", kept.replace("\"Noto\"", "\"Serif\"").toByteArray())
            b.restart()
            assertEquals(WordsFont.Jakarta, b.app.personal.value.font); assertEquals(TextSize.Large, b.app.personal.value.textSize)
        }
    }

    @Test fun `on the desktop - everything larger or smaller, kept, and the number keys' usual shortcuts`() {
        desktop().use { b ->
            val c = b.app.personalChoices()
            val d = c.picture.value.desktop!!
            assertEquals("100%", d.scale)
            assertEquals(WordsChoices.shortcuts(true), d.shortcuts)
            // Enter sends on a desktop unless chosen otherwise.
            assertEquals(EnterKey.Sends, b.app.personal.value.enter)
            assertTrue(b.app.key(DesktopKey(command = true, key = "=")))
            eventually("larger") { b.app.personal.value.desktopScale == 110 }
            b.app.key(DesktopKey(true, "-")); b.app.key(DesktopKey(true, "-"))
            eventually("smaller") { b.app.personal.value.desktopScale == 90 }
            c.larger()
            eventually("from the page too") { b.app.personal.value.desktopScale == 100 }
            b.app.key(DesktopKey(true, "-"))
            eventually("smaller again") { c.picture.value.desktop!!.scale == "90%" }
            b.app.key(DesktopKey(true, "0"))
            eventually("back to its own size") { b.app.personal.value.desktopScale == 100 }
            repeat(20) { b.app.key(DesktopKey(true, "+")) }
            eventually("as large as it goes") { b.app.personal.value.desktopScale == 200 }
            eventually("no larger on the page") { !c.picture.value.desktop!!.larger }
            assertFalse("a key without Ctrl or ⌘ is the screen's", b.app.key(DesktopKey(false, "-")))
            // The number keys: the nth server, the last one with 9.
            val (_, second) = b.another("vestry-mac")
            eventually("two") { b.home.servers.picture.value.chooser.rows.size == 2 }
            assertTrue(b.app.key(DesktopKey(true, "2")))
            eventually("the second server") { b.home.home.picture.value.top?.name == "vestry-mac" }
            b.app.key(DesktopKey(true, "1"))
            eventually("the first") { b.home.home.picture.value.top?.name == "attic-box" }
            b.app.key(DesktopKey(true, "9"))
            eventually("the last") { b.home.home.picture.value.top?.name == "vestry-mac" }
            assertFalse("no third server", b.app.key(DesktopKey(true, "3")))
            assertTrue(second.value.isNotEmpty())
            b.restart()
            assertEquals(200, b.app.personal.value.desktopScale)
        }
    }

    @Test fun `on a computer Alt and a number are Home's sides, Ctrl and a number its servers`() {
        desktop().use { b ->
            assertTrue(b.app.key(DesktopKey(command = false, key = "2", alt = true)))
            eventually("the ended side") { b.app.home.store.value.arrangement?.side == HomeArrangement.Side.Ended }
            assertTrue(b.app.key(DesktopKey(command = false, key = "1", alt = true)))
            eventually("the live side") { b.app.home.store.value.arrangement?.side == HomeArrangement.Side.Live }
            assertFalse("no fourth side", b.app.key(DesktopKey(command = false, key = "4", alt = true)))
            assertTrue(b.app.key(DesktopKey(command = true, key = "1")))
            assertFalse("no second server, and Ctrl 2 isn't a side", b.app.key(DesktopKey(command = true, key = "2")))
            assertEquals(HomeArrangement.Side.Live, b.app.home.store.value.arrangement?.side)
            val keys = nebrio.manage.WordsChoices.shortcuts(true).map { it.keys }
            assertTrue(keys.toString(), "Alt 1 … 3" in keys)
        }
    }

    @Test fun `a phone has no desktop shortcuts`() {
        Bed().use { b ->
            assertFalse(b.app.key(DesktopKey(true, "=")))
            assertEquals(100, b.app.personal.value.desktopScale)
            // The number keys too. On a phone a number is the screen's own key, and nothing moves.
            b.home.nav.open(LastScreen.Screen.Settings)
            eventually("settings") { b.home.nav.now.value == LastScreen.Screen.Settings }
            assertFalse("a number key is the screen's on a phone", b.app.key(DesktopKey(true, "1")))
            never("moved to Home") { b.home.nav.now.value != LastScreen.Screen.Settings }
        }
    }

    @Test fun `the widths dragged are kept on the device, not in backups, and one that no longer fits isn't forgotten`() {
        desktop().use { b ->
            assertNull(b.app.personal.value.listWidth); assertNull(b.app.personal.value.detailsWidth)
            b.app.paneWidths(list = 420, details = 2600)
            eventually("taken") { b.app.personal.value.listWidth == 420 && b.app.personal.value.detailsWidth == 2600 }
            assertTrue(KeptOutOfBackups.file("manage-choices.json"))
            b.restart()
            assertEquals(420, b.app.personal.value.listWidth)
            assertEquals("wider than any window: kept, the screen narrows it", 2600, b.app.personal.value.detailsWidth)
            b.app.paneWidths(list = null, details = 300)
            eventually("list back to its own") { b.app.personal.value.listWidth == null && b.app.personal.value.detailsWidth == 300 }
        }
    }

    @Test fun `the settings page carries the device's facts`() {
        Bed().use { b ->
            val d = b.app.settings().picture.value.device
            assertTrue(d.notifications); assertFalse(d.logInFolder); assertTrue(d.updatesItself)
        }
        desktop().use { b ->
            val d = b.app.settings().picture.value.device
            assertFalse(d.notifications); assertTrue(d.logInFolder); assertFalse(d.updatesItself)
        }
    }

    @Test fun `kept prompts - none from the start, kept from the box, changed, sent with one press, taken away for good`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            assertTrue(sc.picture.value.box.prompts.isEmpty())
            for (words in listOf("Which songs have no second verse?", "Set the last hymn in larger type.")) { sc.box.type(words); sc.box.savePrompt("") }
            eventually("kept") { sc.picture.value.box.prompts.size == 2 && sc.picture.value.box.promptSend.can }
            val p = sc.picture.value.box.prompts.first()
            sc.box.changePrompt(p.id, "Verses", "List every song in the book without a second verse.")
            eventually("changed") { sc.picture.value.box.prompts.first().text == "List every song in the book without a second verse." }
            sc.box.type("half typed")
            sc.box.sendPrompt(p.id)
            eventually("sent") { b.sent().contains("List every song in the book without a second verse.") }
            // The picture is made a moment after the words are typed.
            eventually("the words are in the box") { sc.picture.value.box.text == "half typed" }
            assertEquals("what was typed stays", "half typed", sc.picture.value.box.text)
            sc.box.removePrompt(sc.picture.value.box.prompts.last().id)
            eventually("taken away") { sc.picture.value.box.prompts.size == 1 }
            b.restart()
            val sc2 = b.app.session(b.key, choirbook)
            eventually("kept as left") { sc2.picture.value.box.prompts.size == 1 }
            assertEquals("Verses", sc2.picture.value.box.prompts.first().title)
            // Not connected: a prompt can't be sent with one press, and says why.
            b.g.refuse(); b.live.drop()
            eventually("why") { !sc2.picture.value.box.promptSend.can }
            assertEquals(Words.notConnectedNothingSent("attic-box"), sc2.picture.value.box.promptSend.why)
        }
    }

    @Test fun `a swipe may rename or start afresh, offered only where it applies`() {
        Bed().use { b ->
            eventually("cards") { b.cards().size == 7 }
            val choices = b.home.home.picture.value.arranging.swipeChoices.map { it.action }
            assertTrue(SwipeAction.Rename in choices && SwipeAction.Restart in choices)
            assertEquals(WordsHome.swipe(SwipeAction.Restart), b.home.home.picture.value.arranging.swipeChoices.first { it.action == SwipeAction.Restart }.label)
            b.home.home.swipes(SwipeAction.Rename, SwipeAction.Restart)
            eventually("set") { b.home.home.picture.value.arranging.swipeLeft == SwipeAction.Rename }
            val g = b.cards().first { it.sessionId == garden }
            assertEquals(SwipeAction.Rename, g.swipeLeft); assertEquals(SwipeAction.Restart, g.swipeRight)
            // At work: never started afresh by a slip.
            assertEquals(SwipeAction.Nothing, b.cards().first { it.sessionId == spokes }.swipeRight)
            b.home.home.swipe(b.key, garden, left = true)
            eventually("renaming") { b.home.home.picture.value.renaming?.sessionId == garden }
            b.home.home.closeMenu()
            b.home.home.swipe(b.key, garden, left = false)
            eventually("asked first") { b.home.home.picture.value.confirming != null }
            assertTrue(b.requestsOf("session.restart").isEmpty())
            b.home.home.confirm(true)
            eventually("started afresh") { b.requestsOf("session.restart").any { it.s("sessionId") == garden.value } }
        }
    }
}
