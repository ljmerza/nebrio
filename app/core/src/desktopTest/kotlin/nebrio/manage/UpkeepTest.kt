package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CompletableDeferred
import nebrio.manage.testing.Bed
import nebrio.home.PhoneNotification
import nebrio.home.WordsAlerts
import nebrio.home.WordsServers
import nebrio.manage.testing.cards
import nebrio.manage.testing.installedBefore
import nebrio.manage.testing.posted
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.model.updates.AppUpdate
import nebrio.testing.Base
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpkeepTest : Base() {
    private val apk = ByteArray(400_000) { (it * 7 % 253).toByte() }
    private fun sha(b: ByteArray) = java.security.MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    private fun offered() = { snap: nebrio.model.wire.JsonObject ->
        val o = snap.o("appOffer"); o["sha256"] = jstr(sha(apk)); o["size"] = jnum(apk.size.toLong())
    }
    private fun Bed.updater() = m.ownUpdate.also { until("offer") { it.offer.value != null } }

    // ---- the app's update

    @Test fun `C-37 one notice per version, still offered in settings after being ignored, and a new one for the next version`() {
        val b = Bed(edit = offered()).closing()
        // Announced by Home's alerts, the one place that announces (C-37); managing keeps the offer in settings.
        b.until("notice") { b.posted(PhoneNotification.Kind.AppUpdate).size == 1 }
        assertEquals(WordsAlerts.appOffer("1.0.0", "attic-box"), b.posted(PhoneNotification.Kind.AppUpdate).single().text)
        b.restart()
        val s = b.m.appSettings().closing()
        b.until("offered in settings") { s.picture.value.update.offer?.startsWith("attic-box has Nebrio 1.0.0 for you") == true }
        never("a second notice") { b.posted(PhoneNotification.Kind.AppUpdate).size > 1 }
        b.live.event(b.fx("app_offer_changed"))
        b.until("the newer one") { b.posted.any { it.text == WordsAlerts.appOffer("1.1.0", "attic-box") } }
        assertEquals(1, b.posted.count { it.text == WordsAlerts.appOffer("1.0.0", "attic-box") })
    }

    @Test fun `C-37 the build to try is offered to the build to try and to no other, and the released app the other way round`() {
        for (offersTrial in listOf(false, true)) for (isTrial in listOf(false, true)) {
            val b = Bed(world = World(app = installedBefore().copy(trial = isTrial)), edit = { offered()(it); if (offersTrial) it.o("appOffer")["trial"] = nebrio.testing.jbool(true) }).closing()
            if (offersTrial == isTrial) {
                b.until("notice") { b.posted(PhoneNotification.Kind.AppUpdate).size == 1 }
                b.updater()
            } else {
                val u = b.m.ownUpdate
                never("an offer of the other app") { u.offer.value != null || b.posted(PhoneNotification.Kind.AppUpdate).isNotEmpty() }
            }
        }
    }

    @Test fun `C-38 the download is cut short in a lift, the phone says so, the installed app is untouched, and trying again carries on`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        b.s.fault(FakeServer.Way.AppFile, FakeServer.Fault.Cut(apk.size / 2L))
        val u = b.updater()
        assertTrue(u.start())
        b.until("failed") { (u.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.BrokeOff }
        assertTrue(u.picture.value.words!!.contains("was interrupted"))
        assertTrue(b.p.installer.asked.isEmpty())
        b.p.installer.answer = CompletableDeferred(InstallEnd.Installed)
        assertTrue(u.start())
        assertFalse("pressing twice doesn't start two", u.start())
        b.until("installed") { u.picture.value.stage is AppUpdate.Stage.Installed }
        val gets = b.s.seen.filter { it.path == "/v1/app.apk" }
        assertTrue(gets.last().headers["Range"]!!.startsWith("bytes="))
        assertEquals("\"${sha(apk)}\"", gets.last().headers["If-Range"])
        assertEquals(WordsUpkeep.installed("1.0.0"), u.picture.value.words)
        b.until("said") { b.said.contains(WordsUpkeep.installed("1.0.0")) }
    }

    @Test fun `a disk that fills up while the new version comes is said, and trying again once there is room gets it`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        b.p.blobs.full = true
        val u = b.updater()
        assertTrue(u.start())
        b.until("said") { (u.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.NoRoom }
        assertTrue(b.p.installer.asked.isEmpty())
        b.p.blobs.full = false
        b.p.installer.answer = CompletableDeferred(InstallEnd.Installed)
        assertTrue(u.start())
        b.until("installed") { u.picture.value.stage is AppUpdate.Stage.Installed }
    }

    @Test fun `C-39 a file signed by somebody else is refused by Android and the phone explains what going on would cost`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        b.p.installer.answer = CompletableDeferred(InstallEnd.Failed(InstallEnd.Failed.Why.OtherSigner, -7))
        val u = b.updater()
        u.start()
        b.until("failed") { u.picture.value.stage is AppUpdate.Stage.Failed }
        assertEquals(WordsUpkeep.signedBySomeoneElseWarning(), u.picture.value.warning)
        assertTrue(u.picture.value.words!!.contains("pairings, settings and unsent messages go with it"))
    }

    @Test fun `CS-49 what arrived isn't a newer Nebrio, so Android is never asked`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        b.p.installer.inspectAs = { nebrio.platform.InstalledApp("dev.nebrio.app", 9_000, "0.9.0") }
        val u = b.updater()
        u.start()
        b.until("failed") { (u.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.NotUsable }
        assertTrue(b.p.installer.asked.isEmpty())
        // A damaged file (another digest) too.
        val c = Bed(edit = { s -> s.o("appOffer")["sha256"] = jstr("00".repeat(32)) }).closing()
        c.s.appFile = apk
        val v = c.updater(); v.start()
        c.until("failed") { (v.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.NotUsable }
    }

    @Test fun `CS-50 Android's permission first, then on, saying no to Android keeps the file ready, and the server without a file says so`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        b.p.installer.mayInstall = false
        val u = b.updater()
        u.start()
        b.until("permission") { u.picture.value.stage == AppUpdate.Stage.NeedsInstallPermission }
        assertEquals(1, b.p.installer.permissionPageOpened)
        b.p.installer.mayInstall = true
        b.p.installer.answer = CompletableDeferred(InstallEnd.Declined)
        u.permissionMayHaveChanged()
        b.until("ready") { u.picture.value.stage is AppUpdate.Stage.Ready }
        assertTrue(u.picture.value.canInstall)
        val downloads = b.s.seen.count { it.path == "/v1/app.apk" }
        b.p.installer.answer = CompletableDeferred(InstallEnd.Installed)
        u.start()
        b.until("installed") { u.picture.value.stage is AppUpdate.Stage.Installed }
        assertEquals(downloads, b.s.seen.count { it.path == "/v1/app.apk" })
        assertEquals("Android is asked again, every time", 2, b.p.installer.asked.size)
        val c = Bed(edit = offered()).closing()
        c.s.appFile = null
        val v = c.updater(); v.start()
        c.until("no file") { (v.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.NoFile }
    }

    @Test fun `the desktop app doesn't update itself and says how`() {
        val b = Bed(edit = offered(), world = World(app = nebrio.manage.testing.installedBefore(), device = InMemoryDevice(desktop = true))).closing()
        val desk = b.m
        b.until("offer") { desk.ownUpdate.offer.value != null }
        b.until("words") { desk.ownUpdate.picture.value.words == WordsUpkeep.desktopUpdate() }
        assertFalse(desk.ownUpdate.start())
    }

    // ---- the server

    // The server's page is Home's: one page per server, with managing's browsing switch added to it.
    private fun Bed.page() = home.servers.also { it.openPage(key) }.let { sv -> until("page") { sv.picture.value.page != null }; sv }

    @Test fun `C-40 the server's page says when it updated, from which version to which`() {
        val b = Bed().closing()
        val sv = b.page()
        b.until("drawn") { sv.picture.value.page?.update?.last != null }
        val last = sv.picture.value.page!!.update!!.last!!
        assertTrue(last, last.contains("0.9.2") && last.contains("1.0.0"))
        assertEquals(true, sv.picture.value.page!!.update!!.switch!!.on)
        sv.update(b.key, false)
        b.until("sent") { b.requestsOf("settings.change").any { it.members["setting"] == jstr("self_update") } }
    }

    @Test fun `C-41 one notification when an update first fails, with the reason and the next try, and one when it gives up`() {
        val b = Bed().closing()
        b.until("live") { b.link.canAct(b.key) }
        b.live.event(b.fx("server_update_changed~failed"))
        b.until("first") { b.posted(PhoneNotification.Kind.ServerUpdate).size == 1 }
        val n = b.posted(PhoneNotification.Kind.ServerUpdate).single()
        assertTrue(n.text, n.text.contains("1.1.0 didn't start within 2 minutes, so 1.0.1 is running again."))
        b.until("card") { b.cards(TroubleCard.Kind.ServerUpdate).isNotEmpty() }
        // Worded once: the notification says what the card says.
        assertEquals(b.cards(TroubleCard.Kind.ServerUpdate).single().title, n.title)
        b.live.event(b.fx("server_update_changed~failed"))
        never("again on the next try") { b.posted(PhoneNotification.Kind.ServerUpdate).size > 1 }
        b.live.event(b.fx("server_update_changed~gave-up"))
        b.until("gave up") { b.posted(PhoneNotification.Kind.ServerUpdate).size == 2 }
        b.live.event(b.fx("server_update_changed"))
        b.until("news gone") { b.showing.none { it.kind == PhoneNotification.Kind.ServerUpdate } }
    }

    @Test fun `C-42 a server in a container explains the container has to be rebuilt, and shows no switch`() {
        val b = Bed().closing()
        val sv = b.page()
        b.live.event(b.fx("server_update_changed"))
        b.until("why") { sv.picture.value.page?.update?.cant != null }
        assertNull(sv.picture.value.page!!.update!!.switch)
        assertTrue(sv.picture.value.page!!.update!!.cant!!.let { "container is updated" in it && "docker compose build --pull" in it })
    }

    @Test fun `the folders beside the projects stand on the server's page, each with since when and from where, and a press takes one back`() {
        val b = Bed().closing()
        val sv = b.page()
        b.until("drawn") { sv.picture.value.page?.folders != null && b.link.canAct(b.key) }
        assertEquals(WordsServers.noFolders, sv.picture.value.page!!.folders!!.says)
        fun settings(vararg folders: String) = b.live.event(b.fx("settings_changed").also { it.o("settings")["allowedFolders"] =
            jarr(*folders.map { f -> jobj("folder" to jstr(f), "since" to jnum(b.w.clock.now()), "deviceName" to jstr("Priya's phone")) }.toTypedArray()) })
        settings("/home/priya/choir", "/home/priya/songs")
        b.until("both") { sv.picture.value.page!!.folders!!.rows.map { it.folder } == listOf("/home/priya/choir", "/home/priya/songs") }
        assertTrue(sv.picture.value.page!!.folders!!.rows[0].since.endsWith(", asked for on Priya's phone"))
        sv.takeBack(b.key, "/home/priya/songs")
        b.until("sent") { b.requestsOf("folders.take_back").size == 1 }
        assertEquals("/home/priya/songs", b.requestsOf("folders.take_back").single().s("folder"))
        assertNull("nothing is asked", sv.picture.value.asking)
        settings("/home/priya/choir")
        b.until("gone from it") { sv.picture.value.page!!.folders!!.rows.size == 1 }
    }

    @Test fun `the server's own log switches from the phone and its contents never come to the phone`() {
        val b = Bed().closing()
        val sv = b.page()
        b.until("drawn") { sv.picture.value.page?.serverLog != null && b.link.canAct(b.key) }
        sv.serverLog(b.key, true)
        b.until("sent") { b.requestsOf("server_log.switch").size == 1 }
        assertEquals(nebrio.home.WordsServers.serverLogNote, sv.picture.value.page!!.serverLog!!.note)
    }

    // ---- the connection log and the debug log

    @Test fun `C-47 CS-56 the copied connection log tells the story and holds nothing to connect with`() {
        val b = Bed().closing()
        b.s.lives.last().drop()
        b.until("reconnected") { b.s.lives.size >= 2 && b.link.canAct(b.key) }
        // The connection log screen is Home's.
        val l = b.home.servers
        l.openLog(b.key)
        b.until("entries") { l.picture.value.log?.stretches?.isNotEmpty() == true }
        l.copyLog()
        val text = b.p.clipboard.copied.single()
        assertTrue(text.contains("0.9.0"))
        assertTrue(text.contains(b.g.address.host))
        val key = b.s.devices.first().key
        assertFalse(text.contains(key))
        b.until("said") { l.picture.value.log?.copied == true }
        l.clearLog()
        b.until("asked") { l.picture.value.asking != null }
        l.answer(true)
        b.until("cleared") { l.picture.value.log?.empty != null }
    }

    @Test fun `what is in the debug log is named once each, every kind this app writes by its own name, and one it doesn't know last`() {
        fun named(vararg k: String) = WordsUpkeep.logKinds(k.toList()).substringAfter("it ended (").substringBefore(")")
        assertEquals("connections, other things", named("Kiln", "Connection", "Glaze"))
        val all = AppDebugLog.Kind.entries.map { named(it.name) }
        assertEquals("$all", all.size, all.distinct().size); assertFalse("$all", "other things" in all)
    }

    @Test fun `the debug log on a full disk loses its line, and nothing else stops for it`() {
        val b = Bed().closing()
        b.m.debugLog.switchOn()
        val before = b.m.debugLog.now.value.sizeBytes
        b.p.blobs.full = true
        b.m.debugLog.note(AppDebugLog.Kind.Screen, AppDebugLog.Result.Done)
        b.m.debugLog.recordCrash(IllegalStateException("x"))
        assertEquals(1, b.m.debugLog.crashRecords.value.size)
        b.p.blobs.full = false
        b.m.debugLog.note(AppDebugLog.Kind.Screen, AppDebugLog.Result.Done)
        assertTrue(b.m.debugLog.now.value.sizeBytes > before)
    }

    @Test fun `C-43 the debug log turned on yesterday at nine goes off by itself at nine today, across a restart`() {
        val b = Bed().closing()
        b.m.debugLog.switchOn()
        b.m.debugLog.note(AppDebugLog.Kind.Screen, AppDebugLog.Result.Done)
        val restarted = b.restart().manage
        b.until("on after restart") { restarted.debugLog.now.value.on }
        b.w.clock.advanceBy(24 * 3_600_000L + 1_000)
        b.until("off") { !restarted.debugLog.now.value.on }
    }

    @Test fun `C-44 CS-57 the log sent to the server says where it is there, and holds no project name and no typed sentence`() {
        val b = Bed().closing()
        val s = b.m.appSettings().closing()
        s.logOn()
        b.answer("files.open") { b.ok("files.open.answer") }
        val f = b.m.file(b.key, "/home/priya/code/choirbook/README.md").closing()
        b.until("opened") { f.picture.value.shown is FileShown.Text }
        b.m.debugLog.note(AppDebugLog.Kind.Request, AppDebugLog.Result.Done, 120, 300, ref = "/home/priya/code/choirbook/README.md")
        s.sendLog(b.key)
        b.until("sent") { s.picture.value.press is Press.Done }
        val savedAt = s.picture.value.sentPlace!!
        assertTrue(savedAt, savedAt.startsWith("/home/priya/.local/state/nebrio-host/app-logs/"))
        assertTrue(s.copyLogPlace()); assertEquals(savedAt, b.p.clipboard.copied.last())
        val body = String(b.s.appLogs.single().bytes)
        assertTrue(body.isNotEmpty())
        assertFalse(body.contains("choirbook")); assertFalse(body.contains("README"))
    }

    @Test fun `switching off notifications for questions asks first, other kinds don't`() {
        val b = Bed().closing()
        val s = b.m.appSettings().closing()
        val p = s.picture.value.prefs
        // The choices are Home's (kept in home.json, used by its alerts); managing's settings change them and ask first.
        val choices = b.home.choices
        s.setPrefs(p.copy(accountAndLimits = false))
        b.until("saved") { !choices.prefs.value.accountAndLimits }
        s.setPrefs(choices.prefs.value.copy(questions = false))
        b.until("asked") { s.question.value != null }
        assertTrue(choices.prefs.value.questions)
        s.yes()
        b.until("off") { !choices.prefs.value.questions }
        assertFalse(b.restart().home.choices.prefs.value.questions)
    }

    @Test fun `with account notifications off nothing is posted, the card still shows, and nothing comes later`() {
        // Home's own dispatcher, so the test knows when Home (its alerts too) has taken in the switch, and then the card. A card
        // that reaches it before the switch, or after it is on again, is posted, and rightly.
        val d = nebrio.home.HomeDispatcher()
        val b = Bed(homeDispatcher = d).closing()
        b.until("live") { b.link.canAct(b.key) }
        b.home.choices.set(nebrio.home.HomeState.defaultPrefs.copy(accountAndLimits = false))
        b.until("taken in as off") { !b.home.inputs.value.state.prefs.accountAndLimits && d.idle }
        b.live.event(b.fx("agent_changed~signed-out"))
        b.until("card") { b.cards(TroubleCard.Kind.Account).any { it.urgent } }
        val card = b.cards(TroubleCard.Kind.Account).first { it.urgent }
        b.until("on Home, taken in while off") { b.home.home.picture.value.notices.any { it.key.startsWith("${b.key.value}|${card.dismissKey}") } && d.idle }
        b.home.choices.set(nebrio.home.HomeState.defaultPrefs)
        never("posted") { b.posted(PhoneNotification.Kind.Account).isNotEmpty() }
    }

    @Test fun `cancelled while the file is checked - Android isn't asked, and the next start checks it again`() {
        val b = Bed(edit = offered()).closing()
        b.s.appFile = apk
        // The check is held (Android reading the file) while the person cancels.
        val checking = java.util.concurrent.CountDownLatch(1)
        val go = java.util.concurrent.CountDownLatch(1)
        b.p.installer.inspectAs = { checking.countDown(); go.await(20, java.util.concurrent.TimeUnit.SECONDS); nebrio.platform.InstalledApp("dev.nebrio.app", Long.MAX_VALUE, "next") }
        val u = b.updater()
        u.start()
        assertTrue("checking", checking.await(20, java.util.concurrent.TimeUnit.SECONDS))
        u.cancel()
        b.until("cancelled, the file kept") { u.picture.value.stage is AppUpdate.Stage.Ready }
        go.countDown()
        never("Android asked after cancelling") { b.p.installer.asked.isNotEmpty() || u.picture.value.stage !is AppUpdate.Stage.Ready }
        // Starting again checks the kept file before Android is asked: here it isn't a newer Nebrio any more.
        b.p.installer.inspectAs = { nebrio.platform.InstalledApp("dev.nebrio.app", 9_000, "0.9.0") }
        u.start()
        b.until("refused") { (u.picture.value.stage as? AppUpdate.Stage.Failed)?.why == AppUpdate.Why.NotUsable }
        assertTrue(b.p.installer.asked.isEmpty())
    }
}
