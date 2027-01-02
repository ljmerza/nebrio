package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.files.Download
import nebrio.model.wire.OpenWeb
import nebrio.testing.Base
import nebrio.testing.eventually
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FilesTest : Base() {
    private fun openFolder(b: Bed): FolderScreen {
        b.answer("files.list") { b.ok("files.list.answer") }
        val f = b.m.folder(b.key, path = "/home/priya/code/choirbook").closing()
        eventually("listed") { f.picture.value.rows.isNotEmpty() }
        return f
    }

    @Test fun `C-30 an environment file is locked and says why, the sample next to it opens`() {
        val b = Bed().closing()
        val f = openFolder(b)
        val env = f.picture.value.rows.first { it.name == ".env" }
        assertTrue(env.locked)
        assertEquals(ListedFile.LeadsTo.Explanation, env.leadsTo)
        assertEquals(FolderScreen.Opened.Explained, f.open(env))
        eventually("explained") { f.picture.value.explanation?.contains("Can't be opened from here") == true }
        val sample = f.picture.value.rows.first { it.name == ".env.example" }
        assertFalse(sample.locked)
        val opened = f.open(sample) as FolderScreen.Opened.File
        assertEquals("/home/priya/code/choirbook/.env.example", opened.path)
        b.answer("files.open") { b.ok("files.open.answer") }
        val v = b.m.file(b.key, opened.path).closing()
        eventually("text shown") { v.picture.value.shown is FileShown.Text }
        val t = v.picture.value.shown as FileShown.Text
        assertEquals("# Choirbook", t.lines.first())
        assertTrue(t.markdown)
    }

    @Test fun `C-31 a link to a folder of keys is locked, and typing the path in capitals doesn't help`() {
        val b = Bed().closing()
        val f = openFolder(b)
        val keys = f.picture.value.rows.first { it.name == "keys" }
        assertTrue(keys.locked)
        assertEquals("Link to a folder", keys.kind)
        b.refuse("files.list") { req -> if (req.s("path")?.contains("GnuPG") == true) b.refused("files.open.answer~private-place") else null }
        val typed = b.m.folder(b.key, path = "/home/priya/.GnuPG").closing()
        eventually("refused") { typed.picture.value.note?.contains("From afar it stays shut") == true }
        assertTrue(typed.picture.value.rows.isEmpty())
    }

    @Test fun `C-49 a folder of 6,310 shows 1,000 and the total`() {
        val b = Bed().closing()
        b.answer("files.list") { req ->
            jobj("path" to jstr("/home/priya/code/big"), "crumbs" to jarr(jobj("name" to jstr("big"), "path" to jstr("/home/priya/code/big"))),
                "entries" to nebrio.model.wire.JsonArray(ArrayList((0 until 1000).map { i -> jobj("name" to jstr("f%04d.txt".format(i)), "kind" to jstr("file"), "link" to jbool(false), "size" to jnum(10), "access" to jobj("open" to jbool(true))) })),
                "total" to jnum(6310))
        }
        val f = b.m.folder(b.key, path = "/home/priya/code/big").closing()
        eventually("listed") { f.picture.value.rows.size == 1000 }
        assertEquals("These are the first 1,000 of 6,310.", f.picture.value.countNote)
        assertEquals("an empty page says that it is empty, and not also how many it has", null, WordsFiles.firstOnes(0, 1_240))
        assertEquals(null, WordsFiles.firstOnes(9, 9))
    }

    @Test fun `C-32 the 910 MB log can only be fetched, the 60 GB image not even that, and no byte of it is`() {
        val b = Bed().closing()
        b.answer("files.open") { req -> if (req.s("path")!!.endsWith(".log")) b.ok("files.open.answer~too-big-to-view") else b.ok("files.open.answer~cannot-show") }
        val log = b.m.file(b.key, "/home/priya/code/choirbook/run.log").closing()
        eventually("too big") { log.picture.value.shown is FileShown.OverSize }
        val tb = log.picture.value.shown as FileShown.OverSize
        assertTrue(tb.words, tb.words.contains("910 MB") && tb.words.contains("Download it to read it"))
        assertTrue(tb.canDownload)
        val img = b.m.file(b.key, "/home/priya/disk.iso").closing()
        eventually("can't show") { img.picture.value.shown is FileShown.CantShow }
        val cs = img.picture.value.shown as FileShown.CantShow
        assertFalse(cs.canDownload)
        assertTrue(cs.words, cs.words.contains("60 GB") && cs.words.contains("2 GB"))
        assertNull(img.handOn(Download.Purpose.Save))
        // Even asked directly, nothing over 2 GB starts, and nothing is fetched.
        val started = b.m.downloads.start(b.key, "/home/priya/disk.iso", Download.Purpose.Save, 64_424_509_440, null)
        assertTrue(started is Downloads.Started.NotStarted && started.words.contains("60 GB"))
        assertTrue(b.s.seen.none { it.path.contains("disk.iso") })
    }

    @Test fun `C-33 a download cut halfway carries on, and starts over if the file changed`() {
        val b = Bed().closing()
        val bytes = ByteArray(900_000) { (it % 251).toByte() }
        b.s.files["/home/priya/code/archive.tgz"] = bytes
        b.s.fault(nebrio.testing.FakeServer.Way.File, nebrio.testing.FakeServer.Fault.Cut(bytes.size / 2L))
        val st = b.m.downloads.start(b.key, "/home/priya/code/archive.tgz", Download.Purpose.Save, bytes.size.toLong(), "application/gzip") as Downloads.Started.Going
        eventually("cut short") { b.m.downloads.all.value.single().download.state == Download.State.Interrupted }
        val got = b.m.downloads.all.value.single().download.received
        assertTrue("some arrived ($got)", got in 1 until bytes.size)
        eventually("row says so") { b.m.downloads.rows.value.singleOrNull()?.canGoOn == true }
        assertTrue(b.m.downloads.rows.value.single().state.contains("Interrupted")); assertNull(b.m.downloads.rows.value.single().again)
        assertTrue(b.m.downloads.resume(st.id))
        eventually("done") { b.m.downloads.all.value.single().download.state == Download.State.Done }
        val resumed = b.s.seen.last { it.path.startsWith("/v1/files/content") }
        assertEquals("bytes=$got-", resumed.headers["Range"])
        assertNotNull(resumed.headers["If-Range"])
        assertTrue(b.p.outside.handed.single().bytes!!.contentEquals(bytes))

        // Rebuilt meanwhile: the whole new file comes, and nothing of the old is joined to it.
        val second = ByteArray(700_000) { (it % 13).toByte() }
        b.s.files["/home/priya/code/archive2.tgz"] = bytes
        b.s.fault(nebrio.testing.FakeServer.Way.File, nebrio.testing.FakeServer.Fault.Cut(bytes.size / 2L))
        val st2 = b.m.downloads.start(b.key, "/home/priya/code/archive2.tgz", Download.Purpose.Share, bytes.size.toLong(), null) as Downloads.Started.Going
        eventually("cut short again") { b.m.downloads.all.value.first { it.id == st2.id }.download.state == Download.State.Interrupted }
        b.s.files["/home/priya/code/archive2.tgz"] = second
        b.m.downloads.resume(st2.id)
        eventually("done again") { b.m.downloads.all.value.first { it.id == st2.id }.download.state == Download.State.Done }
        assertTrue(b.p.outside.handed.last().bytes!!.contentEquals(second))
        // Beside each stands what it was fetched for, once more; and nothing beside one that isn't whole.
        eventually("both offered again") { b.m.downloads.rows.value.associate { it.id to it.again } == mapOf(st.id to "Save again", st2.id to "Share again") }
        eventually("says it begun anew") { b.m.downloads.rows.value.firstOrNull { it.id == st2.id }?.note?.contains("Started over") == true }
    }

    @Test fun `C-33 pressing twice doesn't start two, stop keeps what arrived, and a restart can still carry on`() {
        val b = Bed().closing()
        val bytes = ByteArray(300_000) { 7 }
        b.s.files["/p/a.bin"] = bytes
        b.s.fault(nebrio.testing.FakeServer.Way.File, nebrio.testing.FakeServer.Fault.Cut(bytes.size / 2L))
        val first = b.m.downloads.start(b.key, "/p/a.bin", Download.Purpose.OpenIn, null, null)
        val second = b.m.downloads.start(b.key, "/p/a.bin", Download.Purpose.OpenIn, null, null)
        assertTrue(first is Downloads.Started.Going)
        assertTrue(second is Downloads.Started.AlreadyGoing || b.m.downloads.all.value.size == 1)
        eventually("cut") { b.m.downloads.all.value.single().download.state == Download.State.Interrupted }
        // The app restarts: the partial file and its ETag are still there.
        b.restart()
        val again = b.m
        val item = again.downloads.all.value.single()
        assertEquals(Download.State.Interrupted, item.download.state)
        again.downloads.resume(item.id)
        eventually("done after restart") { again.downloads.all.value.single().download.state == Download.State.Done }
        assertTrue(b.p.outside.handed.last().bytes!!.contentEquals(bytes))
    }

    @Test fun `C-33 what had arrived when the app was ended in the middle isn't fetched again`() {
        val b = Bed().closing()
        val bytes = ByteArray(600_000) { (it % 241).toByte() }
        b.s.files["/p/film.bin"] = bytes
        b.s.fault(nebrio.testing.FakeServer.Way.File, nebrio.testing.FakeServer.Fault.Stall(400_000))
        b.m.downloads.start(b.key, "/p/film.bin", Download.Purpose.Save, bytes.size.toLong(), null)
        eventually("most of it here") { b.m.downloads.all.value.single().download.received == 400_000L }
        // Another start over what lies on the disk at this moment: the app before it had no time to write anything more.
        val again = Downloads(b.link, b.p.blobs, (b.p.files as nebrio.platform.InMemoryFileStore).survivor(), b.w.clock, b.p.platform, b.w.scope)
        val item = again.all.value.single()
        assertEquals(Download.State.Interrupted, item.download.state)
        assertEquals("what lies here counts", 400_000L, item.download.received)
        assertTrue(again.resume(item.id))
        eventually("done") { again.all.value.single().download.state == Download.State.Done }
        assertEquals("bytes=400000-", b.s.seenAt("/v1/files/content").last().headers["Range"])
        assertTrue(b.p.outside.handed.single().bytes!!.contentEquals(bytes))
    }

    @Test fun `C-33 a phone that fills up on the way stops the download and says so, and it goes on once there is room`() {
        val b = Bed().closing()
        val bytes = ByteArray(200_000) { 9 }
        b.s.files["/p/big.bin"] = bytes
        b.p.blobs.full = true
        val going = b.m.downloads.start(b.key, "/p/big.bin", Download.Purpose.Save, bytes.size.toLong(), null) as Downloads.Started.Going
        eventually("broken off") { b.m.downloads.all.value.single().download.state == Download.State.Interrupted }
        assertEquals(WordsFiles.noRoom(), b.m.downloads.all.value.single().note)
        b.p.blobs.full = false
        assertTrue(b.m.downloads.resume(going.id))
        eventually("done") { b.m.downloads.all.value.single().download.state == Download.State.Done }
        assertTrue(b.p.outside.handed.single().bytes!!.contentEquals(bytes))
    }

    @Test fun `C-33 what has arrived is kept seven days, also across a restart, and then goes with its file`() {
        val b = Bed().closing()
        val bytes = ByteArray(300_000) { 5 }
        b.s.files["/p/week.bin"] = bytes
        b.s.fault(nebrio.testing.FakeServer.Way.File, nebrio.testing.FakeServer.Fault.Cut(bytes.size / 2L))
        b.m.downloads.start(b.key, "/p/week.bin", Download.Purpose.Save, bytes.size.toLong(), null)
        eventually("cut") { b.m.downloads.all.value.singleOrNull()?.download?.state == Download.State.Interrupted }
        val part = b.m.downloads.all.value.single().download.partialFile
        b.w.clock.advanceBy(6 * DayMillis + 23 * 3_600_000L)
        b.restart()
        assertEquals("still there on the seventh day", 1, b.m.downloads.all.value.size)
        assertNotNull(b.p.blobs.read(part))
        b.w.clock.advanceBy(2 * 3_600_000L)
        b.restart()
        assertTrue(b.m.downloads.all.value.isEmpty())
        assertNull(b.p.blobs.read(part))
    }

    @Test fun `T-6·1 the computer's app takes a file from a server as the phone does`() {
        val b = Bed(world = nebrio.testing.World(app = nebrio.manage.testing.installedBefore(), device = nebrio.platform.InMemoryDevice(desktop = true))).closing()
        b.s.files["/p/plan.pdf"] = ByteArray(5_000) { 3 }
        b.until("connected") { b.link.canAct(b.key) }
        assertTrue(b.m.downloads.start(b.key, "/p/plan.pdf", Download.Purpose.Save, 5_000, null) is Downloads.Started.Going)
        eventually("handed on") { b.p.outside.handed.singleOrNull()?.bytes?.size == 5_000 }
    }

    @Test fun `T-6·1 TS-146 on a computer a page stands in the browser, says so with Close it, and is opened again after it closed`() {
        val b = Bed(world = nebrio.testing.World(app = nebrio.manage.testing.installedBefore(), device = nebrio.platform.InMemoryDevice(desktop = true))).closing()
        val out = b.p.outside.also { it.hasBrowser = true }
        b.until("connected") { b.link.canAct(b.key) }
        val page = b.m.webPage(b.key, OpenWeb.Target.Site(5173)).closing(); fun now() = page.picture.value
        eventually("asked for, and handed to the browser") { out.inBrowser.size == 1 && now().note == nebrio.window.WordsDesktop.pageOpening }
        assertNull("no address to load here", now().url); assertNull(now().inBrowser)
        val flow = out.inBrowser[0].state
        flow.value = nebrio.platform.PageInBrowser.State.Open
        eventually("open") { now().inBrowser?.let { it.words == "Opened in your browser" && it.close == "Close there" } == true && now().note == null }
        page.closeInBrowser(); eventually("closed") { now().inBrowser == null && now().note == nebrio.window.WordsDesktop.pageClosed && now().canReopen }
        page.open(); eventually("again") { out.inBrowser.size == 2 }
        out.inBrowser[1].state.value = nebrio.platform.PageInBrowser.State.CantOpen
        eventually("said") { now().note == nebrio.window.WordsDesktop.pageCantOpen && now().canReopen }
        // The one that is closed says nothing any more.
        flow.value = nebrio.platform.PageInBrowser.State.Open; never("the old one's word", 200) { now().inBrowser != null }
        assertEquals(2, b.requestsOf("web.open").size); assertTrue(out.openedInApp.isEmpty())
    }

    @Test fun `C-34 a screenshot in the scratch folder can be looked at but not saved, a key named like a picture doesn't open`() {
        val b = Bed().closing()
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3)
        b.s.pictures["screenshot-1.png"] = png
        b.answer("files.view_private") { req -> if (req.s("name") == "screenshot-1.png") b.ok("files.view_private.answer") else null }
        b.refuse("files.view_private") { req -> if (req.s("name") == "id_rsa.png") b.refused("files.view_private.answer~not-a-picture") else null }
        val v = b.m.scratch(b.key, AgentKind.ClaudeCode, "screenshot-1.png", SessionId("77aa01c4-spokes")).closing()
        eventually("picture") { (v.picture.value.shown as? FileShown.Picture)?.blob != null }
        assertTrue(b.p.blobs.read((v.picture.value.shown as FileShown.Picture).blob!!)!!.contentEquals(png))
        assertFalse(v.picture.value.canHandOn)
        assertNull(v.handOn(Download.Purpose.Save))
        assertEquals(WordsFiles.viewOnly(), v.picture.value.viewOnlyNote)
        val key = b.m.scratch(b.key, AgentKind.ClaudeCode, "id_rsa.png", SessionId("77aa01c4-spokes")).closing()
        eventually("refused") { key.picture.value.shown is FileShown.Refused }
        assertEquals("Only pictures can be seen in a scratch folder, and this isn't one.", (key.picture.value.shown as FileShown.Refused).words)
    }

    /** Does [then] once, after the first piece of a picture has been written. */
    private class AfterAPiece(private val on: nebrio.platform.Blobs, private val then: () -> Unit) : nebrio.platform.Blobs by on {
        private val once = java.util.concurrent.atomic.AtomicBoolean()
        override fun append(name: String, bytes: ByteArray, off: Int, len: Int) { on.append(name, bytes, off, len); if (once.compareAndSet(false, true)) then() }
    }

    private fun scratchPicture(b: Bed, blobs: nebrio.platform.Blobs) = FileScreen(b.m.link, b.key, "shot.png", SessionId("77aa01c4-spokes"),
        FileScreen.Private(FileScreen.Private.Kind.Scratch, AgentKind.ClaudeCode, "shot.png"), b.m.viewerPrefs, null, blobs, b.app.ticker, b.app.scope)

    @Test fun `a file closed while its picture is coming leaves nothing of it on the disk`() {
        val b = Bed().closing()
        b.s.pictures["shot.png"] = ByteArray(400_000) { 7 }
        b.answer("files.view_private") { b.ok("files.view_private.answer") }
        val closed = java.util.concurrent.CountDownLatch(1)
        lateinit var v: FileScreen
        val made = java.util.concurrent.CountDownLatch(1)
        v = scratchPicture(b, AfterAPiece(b.p.blobs) { made.await(); v.close(); closed.countDown() }).closing()
        made.countDown()
        assertTrue(closed.await(10, java.util.concurrent.TimeUnit.SECONDS))
        eventually("nothing left") { b.p.blobs.list().none { it.startsWith("view-") } }
        never("it comes back", 300) { b.p.blobs.list().any { it.startsWith("view-") } }
    }

    @Test fun `a picture the full disk doesn't take is said to have failed, and can be tried again`() {
        val b = Bed().closing()
        b.answer("files.view_private") { b.ok("files.view_private.answer") }
        b.p.blobs.full = true
        val v = scratchPicture(b, b.p.blobs).closing()
        eventually("said") { (v.picture.value.shown as? FileShown.Picture)?.failed == WordsFiles.pictureFailed() }
        b.p.blobs.full = false; v.retry()
        eventually("there") { (v.picture.value.shown as? FileShown.Picture)?.blob != null }
    }

    @Test fun `two views of one picture don't take it from each other, and what a killed app left is gone at the next start`() {
        val b = Bed().closing()
        b.answer("files.view_private") { b.ok("files.view_private.answer") }
        fun FileScreen.blob() = (picture.value.shown as? FileShown.Picture)?.blob
        val one = scratchPicture(b, b.p.blobs).closing(); eventually("one") { one.blob() != null }
        val two = scratchPicture(b, b.p.blobs).closing(); eventually("two") { two.blob() != null }
        one.close()
        assertNotNull(b.p.blobs.read(two.blob()!!))
        b.p.blobs.write("view-00aa", byteArrayOf(1))
        b.restart()
        assertNull(b.p.blobs.read("view-00aa"))
    }

    @Test fun `a plan is shown as text, view only`() {
        val b = Bed().closing()
        b.answer("files.view_private") { jobj("view" to jobj("kind" to jstr("text"), "size" to jnum(11), "text" to jstr("salt\nmoss"), "cut" to jbool(false), "markdown" to jbool(false), "etag" to jstr("\"s\""))) }
        val v = b.m.plan(b.key, AgentKind.ClaudeCode, "plan.md").closing()
        eventually("text") { v.picture.value.shown is FileShown.Text }
        assertEquals(listOf("salt", "moss"), (v.picture.value.shown as FileShown.Text).lines)
        assertFalse(v.picture.value.canHandOn)
        assertEquals("plan", b.requestsOf("files.view_private").last().s("kind"))
    }

    @Test fun `C-50 an attachment from six weeks ago gives its age as the reason`() {
        val b = Bed().closing()
        b.refuse("files.open") { b.refused("files.open.answer~not-kept") }
        val v = b.m.file(b.key, "/attachments/u-1/photo.jpg").closing()
        eventually("refused") { v.picture.value.shown is FileShown.Refused }
        assertEquals("Look for the original where it was sent from. The copy that was here went after 90 days.", (v.picture.value.shown as FileShown.Refused).words)
    }

    /** A folder beside the projects: refused until [yes], asked about by the server; what it holds afterwards. */
    private fun asksFirst(b: Bed, yes: () -> Boolean) {
        b.refuse("files.list") { if (yes()) null else b.refused("files.list.answer~ask-first") }
        b.answer("files.list") { jobj("path" to jstr("/home/priya/notes"), "crumbs" to jarr(jobj("name" to jstr("notes"), "path" to jstr("/home/priya/notes"))),
            "entries" to jarr(jobj("name" to jstr("todo.md"), "kind" to jstr("file"), "link" to jbool(false), "access" to jobj("open" to jbool(true)))), "total" to jnum(1)) }
    }

    @Test fun `C-35 a folder that gets its yes on another device opens here a moment later, and one that loses it closes without a question`() {
        val b = Bed().closing()
        var yes = false
        asksFirst(b) { yes }
        b.refuse("folders.allow") { b.refused("folders.allow.answer~needs-confirmation") }
        val f = b.m.folder(b.key, path = "/home/priya/notes").closing()
        eventually("asked") { f.picture.value.question != null }
        yes = true
        b.live.event(b.fx("settings_changed"))
        eventually("listed now") { f.picture.value.rows.map { it.name } == listOf("todo.md") }
        assertNull(f.picture.value.note)
        f.no(); yes = false
        val asked = b.requestsOf("folders.allow").size
        b.live.event(b.fx("settings_changed"))
        eventually("closed") { f.picture.value.asks }
        never("nobody pressed anything") { f.picture.value.question != null || b.requestsOf("folders.allow").size != asked }
    }

    @Test fun `CS-39 the first look at a folder beside the projects asks, in the server's words - left closed it says so, and a press asks again`() {
        val b = Bed().closing()
        var yes = false
        asksFirst(b) { yes }
        b.refuse("folders.allow") { r -> if (r.members["confirmed"] == null) b.refused("folders.allow.answer~needs-confirmation") else { yes = true; null } }
        val f = b.m.folder(b.key, path = "/home/priya/notes").closing()
        eventually("asked") { f.picture.value.question != null }
        assertEquals(b.fx("folders.allow.answer~needs-confirmation").o("refused").o("confirmation").s("says"), f.picture.value.question!!.says)
        f.no()
        eventually("left closed") { f.picture.value.question == null && f.picture.value.note == WordsFiles.notLetIn && f.picture.value.canRetry }
        assertEquals(1, b.requestsOf("folders.allow").size)
        f.refresh()
        eventually("asked again") { f.picture.value.question != null }
        f.yes()
        eventually("open") { f.picture.value.rows.map { it.name } == listOf("todo.md") }
        assertFalse(f.picture.value.asks)
        assertEquals("/home/priya/notes", b.requestsOf("folders.allow").last().s("path"))
    }

    @Test fun `CS-39 a file and a page in such a folder ask as well, and where no yes helps the reason is said`() {
        val b = Bed().closing()
        var yes = false
        b.refuse("files.open") { if (yes) null else b.refused("files.open.answer~ask-first") }
        b.refuse("web.open") { if (yes) null else b.refused("files.open.answer~ask-first") }
        var allowed: () -> nebrio.model.wire.JsonObject? = { b.refused("folders.allow.answer~needs-confirmation") }
        b.refuse("folders.allow") { allowed() }
        b.answer("web.open") { b.ok("web.open.answer").also { it["expiresAt"] = jnum(b.w.clock.now() + 3 * 3_600_000L) } }
        val file = b.m.file(b.key, "/home/priya/notes/todo.md").closing()
        val page = b.m.webPage(b.key, nebrio.model.wire.OpenWeb.Target.Folder("/home/priya/notes")).closing()
        eventually("both ask") { file.picture.value.question != null && page.picture.value.folderQuestion != null }
        assertTrue((file.picture.value.shown as FileShown.Refused).asks && page.picture.value.asks)
        yes = true
        allowed = { null }
        file.yes(); page.yes()
        eventually("both open") { file.picture.value.shown is FileShown.Text && page.picture.value.url != null }
        yes = false
        allowed = { b.refused("folders.allow.answer~out-of-reach") }
        file.retry()
        eventually("why") { (file.picture.value.shown as? FileShown.Refused)?.words == "No device may see this place." }
        assertNull(file.picture.value.question)
    }

    @Test fun `CS-45 why a file won't open is said in the server's sentence for it, whatever the reason is called, and where the app has the way on it says that`() {
        val b = Bed().closing()
        for (sample in listOf("no-permission", "swapped", "is-folder", "gone", "private-place", "secret-file", "mac-switch-off", "too-big", "unknown-why")) {
            val said = b.refused("files.open.answer~$sample")
            b.s.policy = { nebrio.testing.FakeServer.Policy.Refuse(said) }
            val v = b.m.file(b.key, "/home/priya/x").closing()
            eventually("refused $sample") { (v.picture.value.shown as? FileShown.Refused)?.words == said.s("says") }
        }
        b.s.policy = { nebrio.testing.FakeServer.Policy.Refuse(b.refused("files.open.answer~gone").also { it["says"] = jstr("") }) }
        val v = b.m.file(b.key, "/home/priya/x").closing()
        eventually("nothing said by the server") { (v.picture.value.shown as? FileShown.Refused)?.words == "This can't be opened." }
    }

    @Test fun `CS-62 nothing is opened on a server that isn't connected, the folder says so and keeps what it showed`() {
        val b = Bed().closing()
        val f = openFolder(b)
        b.g.refuse()
        b.live.drop()
        eventually("offline") { !b.link.canAct(b.key) }
        eventually("marked old") { f.picture.value.old != null }
        assertTrue(f.picture.value.rows.isNotEmpty())
        assertEquals(FolderScreen.Opened.CantNow, f.open(f.picture.value.rows.first { it.name == "data" }))
        val before = b.s.requests.size
        val v = b.m.file(b.key, "/home/priya/code/choirbook/README.md").closing()
        eventually("can't now") { (v.picture.value.shown as? FileShown.Refused)?.words?.let { it == WordsCommon.notConnected("attic-box") || "onnect" in it } == true }
        assertEquals(before, b.s.requests.size)
    }

    @Test fun `CS-61 a forgotten server's folder sends nothing anywhere`() {
        val b = Bed().closing()
        val f = openFolder(b)
        kotlinx.coroutines.runBlocking { b.app.connections.forget(b.key) }
        b.m.forget(b.key)
        val before = b.s.requests.size
        f.refresh()
        eventually("says forgotten") { f.picture.value.note == WordsCommon.forgotten() }
        assertEquals(before, b.s.requests.size)
    }

    @Test fun `crumbs lead back up, and sizes or ages that can't be read are left out`() {
        val b = Bed().closing()
        val f = openFolder(b)
        assertEquals(listOf("code", "choirbook"), f.picture.value.crumbs.map { it.name })
        val weird = f.picture.value.rows.first { it.name == "old.log" }
        assertEquals("", weird.detail)
        assertEquals("the name first, then that it is closed and why, then what it is, and nothing of what isn't known", "old.log, closed. The computer doesn't let Nebrio in here. File", weird.spoken)
        assertTrue(f.up())
        eventually("up") { b.requestsOf("files.list").last().s("path") == "/home/priya/code" }
    }

    @Test fun `CS-37 VS-28 a web page keeps to its own site, asks before an outside address and refuses the rest`() {
        val b = Bed(homeDispatcher = nebrio.home.HomeDispatcher()).closing()
        b.answer("web.open") { b.ok("web.open.answer").also { it["expiresAt"] = jnum(b.w.clock.now() + 3 * 3_600_000L) } }
        val p = b.m.webPage(b.key, OpenWeb.Target.Site(5173)).closing()
        eventually("url") { p.picture.value.url != null }
        val page = p.picture.value.url!!
        assertEquals(Navigation.Allow, p.navigate(page + "about", byTap = true))
        val ask = p.navigate("https://user@evil.example.co.uk/login", byTap = true) as Navigation.OnceAgreed
        assertEquals("example.co.uk", ask.address.site)
        assertNotNull(ask.address.warning)
        eventually("pending shown") { p.picture.value.pendingLink?.whole == "https://user@evil.example.co.uk/login" }
        p.openPendingOutside()
        assertEquals(listOf("https://user@evil.example.co.uk/login"), b.p.outside.opened)
        // The few addresses of other apps: whole, by a tap alone.
        for (a in listOf("geo:51.5,0.1", "mailto:priya@example.com?subject=Scores", "sms:+441234", "TEL:+441234")) {
            assertTrue(a, p.navigate(a, byTap = false) is Navigation.Refuse); assertNull(p.picture.value.pendingLink)
            assertEquals(a, (p.navigate(a, byTap = true) as Navigation.OnceAgreed).address.whole); eventually(a) { p.picture.value.question?.address?.whole == a }
            p.dropPending(); eventually("dropped") { p.picture.value.question == null }
        }
        for (bad in listOf("nebrio://join#x", "intent://x", "file:///etc/passwd", "javascript:alert(1)", "content://x/y", "data:text/html,hi")) assertTrue(bad, p.navigate(bad, byTap = true) is Navigation.Refuse)
        assertTrue(p.navigate("https://example.com/", byTap = false, newWindow = true) is Navigation.Refuse)
        assertFalse(WebRules.fileAccess || WebRules.geolocation || WebRules.multipleWindows)
        // Three hours on, this opening is over, and the page sends the person back to its session.
        // The order that broke it once, every time: the clock goes past the link's end while the app's ticker is
        // between publishing a moment and choosing its next wake-up, and Home, whose countdowns ask the ticker for each next
        // second, takes its turn only after (on a busy computer: late, so what it asks for is past and nothing).
        b.homeDispatcher!!.hold()
        try { nebrio.testing.advanceAcrossStep(b.w.clock, b.app.ticker, 3 * 3_600_000L + 1_000) } finally { b.homeDispatcher.release() }
        eventually("expired") { p.picture.value.expired }
        assertNull(p.picture.value.url)
        assertEquals(WordsFiles.webExpired(), p.picture.value.note)
        assertTrue(p.navigate(page, byTap = true) is Navigation.Refuse)
    }

    @Test fun `CS-27 a link is for one folder and as long as the server says, and a home folder is refused in words with nothing to try again`() {
        val b = Bed().closing()
        val life = 20 * 60_000L
        b.answer("web.open") { b.ok("web.open.answer").also { it["expiresAt"] = jnum(b.w.clock.now() + life) } }
        val p = b.m.webPage(b.key, OpenWeb.Target.Folder("/home/priya/code/choirbook/site")).closing()
        eventually("open") { p.picture.value.url != null }
        assertTrue(b.requestsOf("web.open").single().o("target").toString(), b.requestsOf("web.open").single().o("target").s("path") == "/home/priya/code/choirbook/site")
        // In steps the connection lives through: a jump of minutes would break it by its silence.
        repeat(29) { n -> b.w.clock.advanceBy(40_000); eventually("tick ${n + 1} heard") { b.link.view(b.key)!!.value.picture!!.heardAt == b.w.clock.now() } }
        never("run out early") { p.picture.value.expired }
        b.w.clock.advanceBy(40_000)
        eventually("run out") { p.picture.value.expired && p.picture.value.canReopen }
        p.open()
        eventually("a new link") { p.picture.value.url != null && b.requestsOf("web.open").size == 2 }

        val home = Bed().closing()
        home.refuse("web.open") { jobj("cause" to jstr("forbidden"), "says" to jstr("A whole home folder isn't opened as a page."), "retry" to jstr("no")) }
        val q = home.m.webPage(home.key, OpenWeb.Target.Folder("/home/priya")).closing()
        eventually("refused") { q.picture.value.note?.contains("home folder") == true }
        assertNull(q.picture.value.url)
        assertFalse(q.picture.value.canReopen)
    }

    @Test fun `viewer prefs stay as the person left them for the next file`() {
        val b = Bed().closing()
        b.answer("files.open") { b.ok("files.open.answer") }
        val v = b.m.file(b.key, "/a.md").closing()
        eventually("text") { v.picture.value.shown is FileShown.Text }
        v.setWrap(false); v.setTextScale(1.4f); v.readAsPage(false)
        b.restart()
        val again = b.m.file(b.key, "/b.md").closing()
        eventually("text") { again.picture.value.shown is FileShown.Text }
        val t = again.picture.value.shown as FileShown.Text
        assertFalse(t.wrap); assertEquals(1.4f, t.textScale, 0.01f); assertFalse(t.asPage)
    }

    @Test fun `a picture is fetched over the pinned connection with the device certificate`() {
        val b = Bed().closing()
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 9, 9)
        b.s.files["/p/shot.png"] = png
        b.answer("files.open") { jobj("kind" to jstr("picture"), "size" to jnum(png.size.toLong()), "mime" to jstr("image/png"), "etag" to jstr("\"e\"")) }
        val v = b.m.file(b.key, "/p/shot.png").closing()
        eventually("fetched") { (v.picture.value.shown as? FileShown.Picture)?.blob != null }
        val seen = b.s.seen.last()
        assertNotNull(seen.clientCertificate)
        assertNull(seen.headers["Authorization"])
        assertTrue(png.contentEquals(b.p.blobs.read((v.picture.value.shown as FileShown.Picture).blob!!)!!))
    }
}
