package nebrio.screens.home

import atlas.FontChoice
import java.io.File
import nebrio.model.connection.PairingLink
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Room
import nebrio.screens.WholeApp
import nebrio.screens.galleryOf
import nebrio.screens.of
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.Test

/**
 * The gallery: every screen of this folder in every state that looks different, drawn over the real core and the made-up
 * server, into `gallery/home/`: at the [Phone]'s size, two pixels to the dp so that its thin lines can be judged on any
 * screen; narrow ones at 320dp, the desktop at 1100 and 1600dp.
 */
class GalleryTest {
    companion object {
        val dir: File by lazy {
            galleryOf("home")
        }

        fun shot(name: String, kit: Kit, widthDp: Int = 360, heightDp: Int = 800, density: Float = 2f, font: FontChoice = FontChoice.Jakarta,
                 fontScale: Float = 1f, room: Room = kit.room, banner: Boolean = false, settle: () -> Unit = {}) {
            settle()
            if (!banner) kit.app.home.alerts.dismissBanner()
            Thread.sleep(150)
            val where = if (room == kit.where.room) kit.where else nebrio.screens.parts.PlainSurroundings(room)
            nebrio.screens.shoot(File(dir, "$name.png"), (widthDp * density).toInt(), (heightDp * density).toInt(), density) {
                Drawn(kit, font, fontScale) { WholeApp(kit.app, where) }
            }
        }
    }

    @Test fun welcome() {
        Kit().use { k ->
            eventually("welcome") { k.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.FirstMeeting }
            shot("welcome_first_meeting", k)
            shot("welcome_first_meeting_320_200pct", k, widthDp = 320, heightDp = 1400, density = 1f, fontScale = 2f)
            k.w.parts.clipboard.clipboard = "eggs, milk, bread"
            k.app.home.welcome.paste()
            eventually("remark") { (k.app.home.welcome.picture.value.showing as? nebrio.home.WelcomePicture.Showing.PasteBox)?.remark != null }
            shot("welcome_paste_not_a_link", k)
        }
        Kit(desktop = true).use { k ->
            eventually("field") { k.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.PasteBox }
            shot("welcome_desktop_field", k, widthDp = 1100, heightDp = 700, density = 1f)
        }
        Kit().use { k ->
            val a = k.pair(edit = Kit::calm)
            val s2 = nebrio.testing.FakeServer(name = "attic-box", serverId = "srv-other", now = k.w.clock::now)
            k.servers += s2
            val g = s2.gate()
            k.app.link(s2.link(List(9) { g.address.copy(port = g.address.port + it) }))
            eventually("question") { k.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.Question }
            shot("welcome_question_link_from_outside", k)
            k.app.home.welcome.showAllAddresses()
            eventually("all addresses") { (k.app.home.welcome.picture.value.showing as? nebrio.home.WelcomePicture.Showing.Question)?.more == null }
            shot("welcome_question_all_addresses", k)
            k.app.home.welcome.decline()
            a.s.codeShowing = false
            k.app.connections.pairing.offer(a.s.link(listOf(a.g.address)), PairingLink.From.Pasted)
            eventually("failed") { k.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.Failed }
            shot("welcome_failed_no_code_showing", k)
        }
    }

    /** A card for each thing a card can say, whole at once, in each size of text and font. */
    @Test fun groups() {
        Kit().use { k ->
            val a = k.pair(name = HarbourHome.SERVER, edit = HarbourHome::edit)
            k.advance(1000)
            shot("home_groups", k, widthDp = 360, heightDp = 1300, density = 2f)
            shot("home_groups_320", k, widthDp = 320, heightDp = 1300, density = 2f)
            shot("home_groups_360_85pct", k, widthDp = 360, heightDp = 1300, density = 1f, fontScale = 0.85f)
            for (f in listOf(FontChoice.Atkinson, FontChoice.Noto)) shot("home_${f.name.lowercase()}", k, widthDp = 360, heightDp = 1300, density = 1f, font = f)
            shot("home_groups_360_200pct", k, widthDp = 360, heightDp = 2400, density = 1f, fontScale = 2f)
            k.app.home.home.find("s"); shot("home_find_offers", k, widthDp = 360, density = 2f); k.app.home.home.widen()
            k.app.home.home.longPress(a.key, nebrio.model.common.SessionId(HarbourHome.CHART))
            shot("home_menu", k, widthDp = 360, heightDp = 1100, density = 1f)
            k.app.home.home.closeMenu()
            val held = a.s.holdBack { it.s("type") == "ask.answer" }
            val card = k.app.home.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId.value == HarbourHome.BERTHS }
            k.app.home.home.answer(a.key, card.ask!!.askId, true)
            eventually("on its way") { k.app.home.home.picture.value.groups.flatMap { it.cards }.any { it.ask?.pressing == true } }
            shot("home_card_allowing", k, widthDp = 360, density = 2f)
            held.let()
        }
        for ((name, ask) in listOf(
            "home_card_allow_long" to Triple("tar -czf /mnt/shed/harbour-books.tgz /home/owner/books && rsync -a --progress /mnt/shed/ boathouse:/srv/kept/ && ls -l", true, false),
            "home_card_allow_masked" to Triple("PGPASSWORD=⟦hidden⟧ pg_dump harbour > berths.sql", false, true),
        )) Kit().use { k ->
            k.pair(name = HarbourHome.SERVER, edit = { HarbourHome.edit(it); HarbourHome.asksFor(it, ask.first, ask.second, ask.third) })
            k.advance(1000)
            shot(name, k, widthDp = 360, heightDp = 480, density = 1f)
        }
    }

    @Test fun home() {
        Kit().use { k ->
            k.pair(sessions = listOf("choirbook", "spokes", "reports", "garden", "docs"), edit = { Kit.calm(it); it.a2("providers").clear() })
            k.advance(1000)
            shot("home_fixture", k, heightDp = 1300)
            HomeUi.of(k.app).noticesOpen.value = true
            shot("home_notices_open", k, heightDp = 1300)
            HomeUi.of(k.app).noticesOpen.value = false
            shot("home_fixture_320_200pct", k, widthDp = 320, heightDp = 2400, density = 1f, fontScale = 2f)
            // Asked for anew each time: what Home holds for itself goes with the drawing that ended.
            for ((sheet, name) in listOf(HomeUi.Sheet.Sort to "home_sort_sheet", HomeUi.Sheet.Usage to "home_usage_sheet", HomeUi.Sheet.Servers to "home_server_chooser")) {
                HomeUi.of(k.app).sheet.value = sheet; shot(name, k)
            }
            k.app.home.home.longPress(Kit.sid("reports").let { k.app.home.inputs.value.keys.first() }, Kit.sid("reports"))
            shot("home_menu_sheet", k)
            val m = k.app.home.home.picture.value.menu!!
            k.app.home.home.choose(m.items.first())
            shot("home_menu_rename", k)
            k.app.home.home.closeMenu()
            k.app.home.home.take(nebrio.home.FindWord(nebrio.home.FindWord.Kind.Project, "spokes", "spokes")); k.app.home.home.find("spo")
            shot("home_narrowed_project", k)
            k.app.home.home.widen()
            k.app.home.home.find("choir")
            shot("home_find", k)
            k.app.home.home.widen()
            k.app.home.home.side(HomeArrangement.Side.Ended); shot("home_ended_side", k)
            k.app.home.home.side(HomeArrangement.Side.Settings); shot("home_settings_side", k, heightDp = 1300)
            k.app.home.home.side(HomeArrangement.Side.Live)
        }
        Kit().use { k ->
            k.pair()
            k.advance(1000)
            shot("home_notices_and_asks", k, heightDp = 1600)
            shot("home_banner_ask", k, banner = true)
        }
    }

    @Test fun servers() {
        Kit().use { k ->
            val a = k.pair(edit = Kit::calm)
            k.app.home.servers.openPage(a.key)
            shot("server_page", k, heightDp = 1500)
            k.app.home.servers.openLog(a.key)
            shot("connection_log", k)
            k.app.home.servers.closeLog()
            k.app.home.servers.confirmForget(a.key)
            shot("server_forget_confirm", k)
            k.app.home.servers.answer(false)
            k.app.home.nav.open(LastScreen.Screen.Home)
            a.g.refuse()
            a.g.dropAll()
            k.w.until("offline", 300_000) { k.app.home.home.picture.value.notices.any { it.kind == nebrio.home.NoticeCard.Kind.Offline } }
            shot("home_offline_notice", k)
        }
    }

    @Test fun desktop() {
        Kit(desktop = true).use { k ->
            k.pair(edit = Kit::calm)
            shot("desktop_1100", k, widthDp = 1100, heightDp = 760, density = 1f)
            k.app.home.home.open(k.app.home.inputs.value.keys.first(), Kit.sid("reports"))
            shot("desktop_1600_session_chosen", k, widthDp = 1600, heightDp = 900, density = 1f)
        }
    }

}

private fun nebrio.model.wire.JsonObject.a2(key: String): MutableList<nebrio.model.wire.JsonValue> = (members[key] as nebrio.model.wire.JsonArray).items
