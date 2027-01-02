package nebrio.app

import nebrio.home.Press
import nebrio.home.PressResult
import nebrio.home.WordsAlerts
import nebrio.home.WordsHolds
import nebrio.home.WelcomePicture
import nebrio.home.NoticeCard
import nebrio.manage.WordsFiles
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsUpkeep
import nebrio.manage.Navigation
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.connection.Reachability
import nebrio.model.updates.AppUpdate
import nebrio.model.wire.OpenWeb
import nebrio.platform.InMemoryDevice
import nebrio.platform.SystemHold
import nebrio.talk.LocalFileRef
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.never
import nebrio.testing.s
import nebrio.testing.a
import nebrio.testing.o
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the system around the app does to it: it ends the app and starts it anew, hands on a press from before, puts it
 * behind another, asks its own questions, takes screenshots. On the whole [App].
 */
class OutlivesTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    // ---- drafts when the system ends the app

    @Test fun `a session's draft and what was attached outlive the system ending the app, what is gone stays gone`() {
        Bed().closing().let { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
            b.p.localFiles.put("ph-1", ByteArray(3_000) { it.toByte() })
            sc.box.attach(LocalFileRef("ph-1", "photo1.jpg", "image/jpeg", LocalFileRef.Kind.Photo))
            eventually("uploaded") { sc.picture.value.box.attachments.size == 1 && b.s.uploads.size == 1 }
            // The shared files are read only when the box is sent (C-27); there must be something to read then.
            b.p.localFiles.put("content://gallery/2", ByteArray(2_000) { 2 })
            b.p.localFiles.put("content://gallery/3", ByteArray(2_000) { 3 })
            b.app.talk.shareInto(b.key, choirbook, listOf(
                LocalFileRef("content://gallery/2", "two.jpg", "image/jpeg", LocalFileRef.Kind.File),
                LocalFileRef("content://gallery/3", "three.jpg", "image/jpeg", LocalFileRef.Kind.File)))
            sc.box.type("half of what I meant")
            eventually("all three in the box") { sc.picture.value.box.attachments.size == 3 && sc.picture.value.box.text == "half of what I meant" }
            eventually("kept in the saved state") { b.p.savedState.text()?.contains("half of what I meant") == true }
            assertTrue("never in a file", b.w.files.list().none { n -> b.w.files.read(n)?.toString(Charsets.UTF_8)?.contains("half of what I meant") == true })

            // The system ends the app; one shared file's grant went with it.
            b.p.savedState.killed()
            b.p.photos.gone += "content://gallery/3"
            val app = b.restart()
            val s2 = app.session(b.key, choirbook)
            eventually("the words back") { s2.picture.value.box.text == "half of what I meant" }
            eventually("what is still there") { s2.picture.value.box.attachments.size == 2 }
            val names = s2.picture.value.box.attachments.map { it.name }
            assertEquals(listOf("photo1.jpg", "two.jpg").sorted(), names.sorted())

            // Sent: it is gone from what is kept.
            s2.box.send()
            eventually("sent") { b.requestsOf("message.send").size == 1 }
            assertEquals("half of what I meant", b.requestsOf("message.send").single().s("text"))
            eventually("gone from the saved state") { b.p.savedState.text()?.contains("half of what I meant") == false }
        }
    }

    @Test fun `a box cleared is gone from what is kept, and a phone restart brings nothing back`() {
        Bed().closing().let { b ->
            val sc = b.app.session(b.key, choirbook)
            sc.box.type("first words")
            eventually("kept") { b.p.savedState.text()?.contains("first words") == true }
            sc.box.type("")
            eventually("cleared, not kept") { b.p.savedState.text()?.contains("first words") == false }
            sc.box.type("second words")
            eventually("kept") { b.p.savedState.text()?.contains("second words") == true }
            b.p.savedState.phoneRestarted()
            val app = b.restart()
            val s2 = app.session(b.key, choirbook)
            eventually("shown") { s2.picture.value.header.name.text.isNotEmpty() }
            never("words back after a restart") { s2.picture.value.box.text.isNotEmpty() }
        }
    }

    @Test fun `the new-session sheet being described comes back with its choices and files, a closed one doesn't`() {
        Bed().closing().let { b ->
            val folder = "/home/priya/code/choirbook"
            b.app.talk.newSessions.begin(b.key, folder, "fix the importer", listOf(LocalFileRef("content://gallery/7", "seven.jpg", "image/jpeg", LocalFileRef.Kind.File)))
            val sheet = b.app.talk.sheet
            eventually("open") { sheet.picture.value?.server == b.key }
            sheet.pickEffort("high")
            sheet.homeNetwork(true)
            // All three, the last press too: what isn't kept yet when the app is ended can't come back.
            eventually("kept") { b.p.savedState.text().let { it != null && "fix the importer" in it && "high" in it && Regex("homeNetwork\\W+true").containsMatchIn(it) } }
            b.p.savedState.killed()
            val app = b.restart()
            eventually("the sheet is back") { app.talk.sheet.picture.value?.text == "fix the importer" }
            val p = app.talk.sheet.picture.value!!
            assertEquals(b.key, p.server)
            assertEquals(folder, p.folder)
            assertEquals("high", p.effort)
            assertTrue(p.homeNetworkOn)
            assertEquals(listOf("seven.jpg"), p.files)
            // Closed: it doesn't open by itself.
            app.talk.sheet.close()
            eventually("kept as waiting") { b.p.savedState.text()?.contains("talk.sheet.aside") == true }
            b.p.savedState.killed()
            val again = b.restart()
            never("a closed sheet back") { again.talk.sheet.picture.value != null }
            // What was written in it isn't lost for that: it stands there when a new session is begun.
            again.talk.newSessions.begin(b.key, null, null, emptyList())
            eventually("the words again") { again.talk.sheet.picture.value?.text == "fix the importer" }
        }
    }

    @Test fun `a share waiting for its server comes back, and a draft of a server that was forgotten doesn't`() {
        Bed().closing().let { b ->
            b.app.share("look at this", listOf(nebrio.home.SharedFile("content://gallery/9", "IMG_9.jpg", "image/jpeg", "com.gallery", "com.gallery")))
            eventually("share sheet") { b.app.home.arrivals.sharing.value != null }
            val what = b.app.home.arrivals.sharing.value!!.what
            b.app.session(b.key, choirbook).box.type("for a server about to go")
            eventually("kept") { b.p.savedState.text()?.contains("for a server about to go") == true }
            b.p.savedState.killed()
            val app = b.restart()
            eventually("the share sheet is back") { app.home.arrivals.sharing.value?.what == what }
            // The server is forgotten in the new app: its draft goes from what is kept too (CS-61).
            kotlinx.coroutines.runBlocking { app.connections.forget(b.key) }
            eventually("its draft gone from the saved state") { b.p.savedState.text()?.contains("for a server about to go") == false }
        }
    }

    // ---- a press on a notification an earlier process posted

    private fun Bed.askNotification(askId: String) = run {
        val id = "ask|${key.value}|$askId"
        w.clock.advanceBy(nebrio.testing.Household.HeldBack)  // somebody was at the computer's keys: it is told only then
        eventually("posted") { showing.any { it.id == id } }
        showing.first { it.id == id }
    }

    @Test fun `a press on an earlier process's notification answers what was shown, once, when its computer is back`() {
        Bed(edit = { nebrio.testing.asksApart(it) }).closing().let { b ->
            val n = b.askNotification("ask-2")
            assertTrue(n.buttons.any { it.press == Press.Allow })
            b.g.refuse(); b.live.drop()
            b.p.savedState.killed()
            val app = b.restart(connected = false)
            eventually("away") { app.connections.view(b.key)?.value?.live == false }
            b.g.reopen()
            assertEquals(PressResult.Waiting, app.home.alerts.press(n.opens, Press.Allow))
            eventually("says it waits, on the same notification") { app.home.alerts.notifications.value.any { it.id == n.id && it.state == WordsAlerts.waitingFor("attic-box") && it.buttons.isEmpty() } }
            assertEquals("never a second press", PressResult.Ignored, app.home.alerts.press(n.opens, Press.Allow))
            eventually("answered once its computer was back") { b.requestsOf("ask.answer").size == 1 }
            val sent = b.requestsOf("ask.answer").single()
            assertEquals("ask-2", sent.s("askId"))
            assertEquals(b.fx("snapshot").a("sessions").items.map { it as nebrio.model.wire.JsonObject }.first { it.s("id") == choirbook.value }
                .a("asks").items.map { it as nebrio.model.wire.JsonObject }.first { it.s("id") == "ask-2" }.s("digest"), sent.s("digest"))
            assertEquals("allow_once", sent.o("reply").s("kind"))
            never("only once") { b.requestsOf("ask.answer").size > 1 }
        }
    }

    @Test fun `what was shown changed since, or went, nothing is sent and the notification says what became of it`() {
        Bed(edit = { nebrio.testing.asksApart(it) }).closing().let { b ->
            val n = b.askNotification("ask-2")
            val gone = b.askNotification("asked-7b")
            b.g.refuse(); b.live.drop()
            b.p.savedState.killed()
            // Meanwhile on the computer: ask-2 now asks something else under the same id; asked-7b was answered there.
            b.s.snapshotEdit = { snap ->
                nebrio.testing.asksApart(snap)
                val all = snap.a("sessions").items.map { it as nebrio.model.wire.JsonObject }
                all.first { it.s("id")!!.endsWith("spokes") }["asks"] = nebrio.testing.jarr()
                all.first { it.s("id") == choirbook.value }.a("asks").items.map { it as nebrio.model.wire.JsonObject }.first { it.s("id") == "ask-2" }["digest"] = nebrio.testing.jstr("b".repeat(64))  // another digest, of the contract's form (64 characters)
                nebrio.manage.testing.shift(snap, b.delta)
            }
            val app = b.restart(connected = false)
            b.g.reopen()
            assertEquals(PressResult.Waiting, app.home.alerts.press(n.opens, Press.Allow))
            assertEquals(PressResult.Waiting, app.home.alerts.press(gone.opens, Press.Refuse))
            eventually("changed since: said") { app.home.alerts.notifications.value.any { it.id == n.id && it.state == WordsAlerts.changedSince } }
            eventually("gone: said") { app.home.alerts.notifications.value.any { it.id == gone.id && it.state == WordsAlerts.movedOn } }
            never("nothing sent") { b.requestsOf("ask.answer").isNotEmpty() }
        }
    }

    @Test fun `a press whose computer isn't reached in time sends nothing and says so`() {
        Bed(edit = { nebrio.testing.asksApart(it) }).closing().let { b ->
            val n = b.askNotification("ask-2")
            b.g.refuse(); b.live.drop()
            b.p.savedState.killed()
            val app = b.restart(connected = false)
            val at = b.w.clock.now()
            assertEquals(PressResult.Waiting, app.home.alerts.press(n.opens, Press.Allow))
            eventually("the wait is on the clock") { b.w.clock.waitsAt(at + nebrio.home.Arrivals.SERVER_MILLIS) }
            b.w.clock.advanceBy(nebrio.home.Arrivals.SERVER_MILLIS)
            eventually("said") { app.home.alerts.notifications.value.any { it.id == n.id && it.state == WordsAlerts.notReachedNothingSent("attic-box") } }
            b.g.reopen()
            app.connections.retryNow(b.key)
            eventually("back") { app.connections.view(b.key)?.value?.live == true }
            never("nothing sent after all") { b.requestsOf("ask.answer").isNotEmpty() }
            assertEquals("used", PressResult.Ignored, app.home.alerts.press(n.opens, Press.Allow))
        }
    }

    @Test fun `an id this app never issued does nothing, after a restart as before`() {
        Bed(edit = { nebrio.testing.asksApart(it) }).closing().let { b ->
            b.askNotification("ask-2")
            b.p.savedState.killed()
            val app = b.restart()
            assertEquals(PressResult.Ignored, app.home.alerts.press("a-0000000000000000ff", Press.Allow))
            never("nothing sent") { b.requestsOf("ask.answer").isNotEmpty() }
        }
    }

    // ---- leaving the app and coming back

    @Test fun `with stay connected off the connections end a short while after leaving, and coming back opens them`() {
        Bed().closing().let { b ->
            b.app.home.choices.set(b.app.home.choices.prefs.value.copy(holdsLine = false))
            b.p.device.onScreenFlow.value = true
            eventually("in front") { b.app.inFront.value }
            // Back within the while: nothing ends.
            b.p.device.onScreenFlow.value = false
            eventually("left") { !b.app.inFront.value }
            val left = b.w.clock.now()
            eventually("the wait is on the clock") { b.w.clock.waitsAt(left + b.w.timings.leaveMillis) }
            b.w.clock.advanceBy(b.w.timings.leaveMillis - 1_000)
            b.p.device.onScreenFlow.value = true
            eventually("in front") { b.app.inFront.value }
            b.w.clock.advanceBy(2_000)
            never("ended though back in time") { b.app.connections.view(b.key)?.value?.live != true }
            // Away for the whole while: they end.
            b.p.device.onScreenFlow.value = false
            eventually("left") { !b.app.inFront.value }
            val left2 = b.w.clock.now()
            eventually("the wait is on the clock") { b.w.clock.waitsAt(left2 + b.w.timings.leaveMillis) }
            b.w.clock.advanceBy(b.w.timings.leaveMillis - 1_000)
            never("ended before its time") { b.app.connections.view(b.key)?.value?.live != true }
            b.w.clock.advanceBy(1_000)
            eventually("ended") { b.app.connections.view(b.key)?.value?.live == false }
            assertEquals(Reachability.DisconnectedByPerson, b.app.connections.view(b.key)?.value?.reachability)
            b.p.device.onScreenFlow.value = true
            eventually("open again") { b.app.connections.view(b.key)?.value?.live == true }
        }
    }

    /** Ended by leaving. Not live for a moment is something else: the clock goes further at once than the line may be silent, and then the app rightly connects anew. */
    private fun ended(b: Bed) = b.app.connections.view(b.key)?.value?.reachability == Reachability.DisconnectedByPerson

    @Test fun `with stay connected on, or on a computer, leaving ends nothing`() {
        Bed().closing().let { b ->
            b.p.device.onScreenFlow.value = true
            eventually("in front") { b.app.inFront.value }
            b.p.device.onScreenFlow.value = false
            eventually("left") { !b.app.inFront.value }
            b.w.clock.advanceBy(b.w.timings.leaveMillis * 4)
            never("ended") { ended(b) }
            b.w.until("live", 120_000) { b.app.connections.view(b.key)?.value?.live == true }
        }
        Bed(world = World(app = nebrio.manage.testing.installedBefore(), device = InMemoryDevice(desktop = true))).closing().let { b ->
            b.app.home.choices.set(b.app.home.choices.prefs.value.copy(holdsLine = false))
            b.p.device.onScreenFlow.value = true
            eventually("in front") { b.app.inFront.value }
            b.p.device.onScreenFlow.value = false
            eventually("left") { !b.app.inFront.value }
            b.w.clock.advanceBy(b.w.timings.leaveMillis * 4)
            never("a computer's window behind others ended its connections") { ended(b) }
            b.w.until("live", 120_000) { b.app.connections.view(b.key)?.value?.live == true }
        }
    }

    // ---- a page in the viewer

    @Test fun `the page's question, and its answers are the core's picture`() {
        val b = Bed().closing()
        b.answer("web.open") { b.ok("web.open.answer").also { it["expiresAt"] = jnum(b.w.clock.now() + 12 * 3_600_000L) } }
        val p = b.m.webPage(b.key, OpenWeb.Target.Site(5173)).closing()
        eventually("url") { p.picture.value.url != null }
        val pic = p.picture.value
        assertEquals(WordsFiles.webTitle("attic-box"), pic.title)
        assertEquals(nebrio.home.WordsHomeFrame.iconClose, pic.close)
        assertNull(pic.question)
        // The page asks to go elsewhere: one question, two answers.
        assertTrue(p.navigate("https://docs.example.com/guide", byTap = true) is Navigation.OnceAgreed)
        eventually("asked") { p.picture.value.question != null }
        val q = p.picture.value.question!!
        assertEquals(WordsFiles.linkAsk("example.com"), q.words)
        assertEquals("https://docs.example.com/guide", q.address.whole)
        assertEquals(nebrio.home.WordsHomeFrame.iconExternal, q.open)
        assertEquals(WordsManageFrame.keepHere, q.stay)
        p.answer(open = false)
        eventually("stayed") { p.picture.value.question == null }
        assertTrue(b.p.outside.opened.isEmpty())
        p.navigate("https://docs.example.com/guide", byTap = true)
        eventually("asked") { p.picture.value.question != null }
        p.answer(open = true)
        eventually("gone") { p.picture.value.question == null }
        assertEquals(listOf("https://docs.example.com/guide"), b.p.outside.opened)
        // The viewer found another computer's certificate: the page goes, and says why.
        p.couldntShow(certificate = true)
        eventually("not shown") { p.picture.value.url == null }
        assertEquals(WordsFiles.pageCertificate, p.picture.value.note)
    }

    @Test fun `a page the viewer couldn't show says so and can be opened again`() {
        val b = Bed().closing()
        b.answer("web.open") { b.ok("web.open.answer").also { it["expiresAt"] = jnum(b.w.clock.now() + 12 * 3_600_000L) } }
        val p = b.m.webPage(b.key, OpenWeb.Target.Site(5173)).closing()
        eventually("url") { p.picture.value.url != null }
        p.couldntShow()
        eventually("said") { p.picture.value.note == WordsFiles.pageCantShow }
        assertTrue(p.picture.value.canReopen)
    }

    // ---- the system's own questions

    @Test fun `an update whose question waits for the app in front says so`() {
        val apk = ByteArray(40_000) { (it * 7 % 253).toByte() }
        val sha = java.security.MessageDigest.getInstance("SHA-256").digest(apk).joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val b = Bed(edit = { snap -> val o = snap.o("appOffer"); o["sha256"] = nebrio.testing.jstr(sha); o["size"] = jnum(apk.size.toLong()) }).closing()
        b.s.appFile = apk
        eventually("offered") { b.m.ownUpdate.offer.value != null }
        b.m.ownUpdate.start()
        eventually("asking Android") { b.m.ownUpdate.picture.value.stage == AppUpdate.Stage.WaitingForAndroid }
        assertFalse(b.m.ownUpdate.picture.value.waitsForFront)
        b.p.installer.waitingFlow.value = true
        eventually("waits for you") { b.m.ownUpdate.picture.value.waitsForFront }
        assertEquals(WordsUpkeep.waitingForFront(), b.m.ownUpdate.picture.value.words)
        b.p.installer.waitingFlow.value = false
        eventually("asked") { !b.m.ownUpdate.picture.value.waitsForFront }
        assertEquals(WordsUpkeep.waitingForAndroid(), b.m.ownUpdate.picture.value.words)
    }

    @Test fun `notifications refused for good are never asked for again, and Home and the settings say where to turn them on`() {
        val b = Bed().closing()
        b.p.notifications.refusedFlow.value = true
        eventually("Home's hold") { b.app.home.home.picture.value.notices.any { it.kind == NoticeCard.Kind.SystemHold && it.title == WordsHolds.title(SystemHold.NotificationsHeld) } }
        val st = b.app.settings()
        eventually("the settings' hold") { st.picture.value.holds.any { it.hold == SystemHold.NotificationsHeld } }
        b.p.notifications.refusedFlow.value = false
        eventually("gone at once") { b.app.home.home.picture.value.notices.none { it.kind == NoticeCard.Kind.SystemHold } }
    }

    @Test fun `after pairing, a phone whose notifications were refused for good isn't asked, it is led to the settings`() {
        val w = World().closing()
        w.parts.notifications.refusedFlow.value = true
        val app = App(w.parts.platform, w.scope, AppConfig(timings = w.timings)).also { a -> AutoCloseable { a.close() }.closing() }.start()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = s.gate().closing(); s.reportedAddresses = listOf(g.address)
        app.home.welcome.type(s.link(listOf(g.address))); app.home.welcome.submit()
        eventually("paired") { app.home.welcome.picture.value.showing is WelcomePicture.Showing.Paired }
        assertEquals(null, (app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Paired)?.asks)
        w.clock.advanceBy(60_000)
        never("asked") { (app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Paired)?.asks != null }
        assertEquals(0, w.parts.notifications.asked)
        // Pressed anyway (a screen that kept the question up): the system's settings open; nothing is asked.
        app.home.welcome.notifications(true)
        eventually("led to the settings") { w.parts.notifications.mendOpened == listOf(SystemHold.NotificationsHeld) }
        assertEquals(0, w.parts.notifications.asked)
    }

    // ---- kept out of screenshots

    @Test fun `a key being typed and a sign-in code's field are kept out of screenshots, nothing else on those pages`() {
        val b = Bed().closing()
        val f = b.m.providerEntry(b.key, null).closing()
        eventually("drawn") { f.picture.value.serverName.isNotEmpty() }
        assertFalse(f.picture.value.secure)
        f.setKey("sk-or-v1-heron".toCharArray())
        eventually("secure while a key is typed") { f.picture.value.secure }
        val s = b.m.signIn(b.key).closing()
        eventually("the page") { s.picture.value.canPaste }
        assertTrue(s.picture.value.secure)
    }

    // ---- what the pages are given

    @Test fun `the settings say the app's version`() {
        val b = Bed().closing()
        val st = b.app.settings()
        eventually("drawn") { st.picture.value.appVersion.isNotEmpty() }
        assertEquals(WordsManageFrame.appVersion("0.9.0"), st.picture.value.appVersion)
    }
}
