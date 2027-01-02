package nebrio.screens.home

import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.screens.Kit
import nebrio.screens.T0
import nebrio.screens.home.GalleryTest.Companion.shot
import nebrio.screens.of
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.set
import org.junit.Test

/** More of the pictures of Home beside [GalleryTest]: with work under its sessions and a line that waits, into `gallery/home/full_*`. */
class FullHomeGalleryTest {
    private val long = "Go through every one of the pictures of the apple harvest, sort them by variety and by the tree they came from, and write down which are blurred"

    private fun lines(k: Kit) = linesOf(k.app.connections.views.value, k.app.home.home.picture.value).sumOf { it.rows.size }

    private fun lined(snap: JsonObject) {
        FullHome.edit(snap); FullHome.later(snap)
        snap["sealedLine"] = FullHome.line(
            FullHome.waiting("w-1", 1, "Write the change log", FullHome.by(FullHome.chart), jobj("kind" to jstr("starting"), "since" to jnum(T0))),
            FullHome.waiting("w-2", 2, long, FullHome.by(FullHome.chart)).also { it["less"] = jobj("network" to jstr("maker_only"), "clean" to jstr("own_left_out")) },
            FullHome.waiting("w-3", null, "Try the new pump driver", FullHome.by(FullHome.tides),
                jobj("kind" to jstr("could_not_start"), "why" to jstr("folder_gone"), "says" to jstr("/home/owner/pump no longer exists."), "at" to jnum(T0))),
            FullHome.waiting("w-4", null, "From a newer server", jobj("kind" to jstr("computer")), jobj("kind" to jstr("thawing"))))
    }

    @Test fun hanging() = Kit().use { k ->
        val p = k.pair("heron", edit = ::lined)
        eventually("line") { lines(k) == 4 }
        shot("full_home", k, heightDp = 2200)
        shot("full_home_320_200pct", k, widthDp = 320, heightDp = 4200, density = 1f, fontScale = 2f)
        k.app.home.home.foldHanging(p.key, SessionId(FullHome.chart), true)
        eventually("folded") { k.app.home.store.value.hanging.folded.isNotEmpty() }
        shot("full_home_folded", k, heightDp = 1700)
        fun sheet() { HomeUi.of(k.app).sheet.value = HomeUi.Sheet.Sort }
        shot("full_sort_sheet", k) { sheet() }; shot("full_sort_sheet_320_200pct", k, widthDp = 320, heightDp = 1800, density = 1f, fontScale = 2f) { sheet() }
        k.app.home.home.longPress(p.key, SessionId(FullHome.chart)); shot("full_menu", k, heightDp = 1000); k.app.home.home.closeMenu()
        k.app.home.home.side(HomeArrangement.Side.Settings); shot("full_settings_side", k)
    }

    @Test fun waiting() = Kit().use { k ->
        val p = k.pair("heron", edit = ::lined)
        eventually("line") { lines(k) == 4 }
        // What is open in the window goes with it: set anew for each picture.
        fun page() { k.app.home.nav.openWaiting(null) }
        shot("full_waiting", k, heightDp = 1700) { page() }
        shot("full_waiting_320_200pct", k, widthDp = 320, heightDp = 4200, density = 1f, fontScale = 2f) { page() }
        p.s.policy = { nebrio.testing.FakeServer.Policy.Refuse(Fixtures.obj("sealed.line.remove.answer~busy").members["refused"] as JsonObject) }
        k.app.home.home.removeWaiting(p.key, "w-2")
        eventually("said") { linesOf(k.app.connections.views.value, k.app.home.home.picture.value).flatMap { it.rows }.any { it.row.press is nebrio.manage.Press.Refused } }
        shot("full_waiting_refused", k) { page() }
        k.app.home.servers.openPage(p.key); shot("full_server_page", k, heightDp = 1500)
        k.app.home.nav.open(LastScreen.Screen.Home)
        k.pair("vestry-mac-with-a-very-long-name") { Kit.calm(it) }
        val away = k.pair("attic-box", edit = FullHome::edit)
        away.g.refuse(); away.live.drop()
        k.w.until("away", 120_000) { k.app.connections.views.value.count { it.live } == 2 }
        shot("full_waiting_all_servers", k, heightDp = 1700) { page() }
        k.app.home.nav.open(LastScreen.Screen.Home); k.app.home.home.side(HomeArrangement.Side.Live)
        shot("full_home_all_servers", k, heightDp = 2600)
    }

    @Test fun nothingWaits() = Kit().use { k ->
        k.pair("heron") { FullHome.edit(it); it["sealedLine"] = FullHome.line(running = 0); it["schedules"] = jarr() }
        k.app.home.nav.openWaiting(null)
        shot("full_waiting_empty", k)
    }

    @Test fun cards() = Kit().use { k ->
        k.pair("heron") { s ->
            FullHome.edit(s); FullHome.session(s, FullHome.chart).also { it["sealed"] = FullHome.sealed(125, "maker_only", "project_left_out_too").also { x -> x["preset"] = jstr("While the kiln cools") }; it["branch"] = jstr("feature/a-long-branch-name-for-the-icons") }
            FullHome.session(s, FullHome.tides).also { it["sealed"] = FullHome.sealed(8, "own_computer_only"); it.o("name").o("text")["text"] = jstr(long) }
            FullHome.session(s, FullHome.asks)["sealed"] = FullHome.sealed(50, "places").also { it["finishesAt"] = jnum(T0 + 9 * 60_000) }
            val x = Fixtures.obj("session_changed~allow-blocked").o("session"); s.a("sessions").items.add(x)
        }
        shot("full_cards", k, heightDp = 2300)
        shot("full_cards_320_200pct", k, widthDp = 320, heightDp = 4600, density = 1f, fontScale = 2f)
    }

    @Test fun ends() = Kit().use { k ->
        val p = k.pair("heron", edit = FullHome::edit)
        p.s.snapshotEdit = FullHome::editTold; p.resnap()
        // What the first picture had to tell may still be on its way: each such banner is put away when it comes, until the one meant here is up.
        eventually("told") { k.app.home.alerts.banner.value?.let { if (it.notification.moreTime == null) k.app.home.alerts.dismissBanner() }; k.app.home.alerts.banner.value?.notification?.moreTime != null }
        shot("full_end_banner", k, banner = true)
        shot("full_end_banner_320_200pct", k, widthDp = 320, heightDp = 900, density = 1f, fontScale = 2f, banner = true)
        val held = p.s.holdBack { true }
        k.app.home.alerts.moreTime(k.app.home.alerts.banner.value!!.notification.opens)
        eventually("pressed") { k.app.home.alerts.banner.value?.notification?.moreTime == null }
        shot("full_end_banner_pressed", k, banner = true)
        held.let(nebrio.testing.FakeServer.Policy.Refuse(Fixtures.obj("sealed.more_time.answer~no-more").members["refused"] as JsonObject))
        eventually("refused") { k.app.home.alerts.banner.value?.notification?.state?.contains("240 minutes") == true }
        shot("full_end_banner_refused", k, banner = true)
    }

    @Test fun desktop() = Kit(desktop = true).use { k ->
        val p = k.pair("heron", edit = ::lined)
        eventually("line") { lines(k) == 4 }
        shot("full_desktop_1100", k, widthDp = 1100, heightDp = 1300, density = 1f)
        k.app.home.home.open(p.key, SessionId(FullHome.chart))
        shot("full_desktop_1600", k, widthDp = 1600, heightDp = 1300, density = 1f)
        k.app.home.nav.open(LastScreen.Screen.Home)
        k.app.home.nav.openWaiting(null)
        shot("full_desktop_waiting", k, widthDp = 1100, heightDp = 1300, density = 1f)
    }
}
