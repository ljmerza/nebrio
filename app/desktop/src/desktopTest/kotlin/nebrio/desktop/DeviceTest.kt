package nebrio.desktop

import nebrio.testing.eventually
import nebrio.platform.SystemHold
import kotlinx.coroutines.async
import nebrio.home.SharedFile
import kotlinx.coroutines.runBlocking
import nebrio.model.files.Download
import nebrio.platform.CameraState
import nebrio.platform.InstallEnd
import nebrio.talk.LocalFileRef
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.awt.datatransfer.Transferable
import java.awt.image.BufferedImage
import java.io.File
import java.nio.file.Files
import javax.imageio.ImageIO

/** Files, the clipboard, the browser, a file's folder; what a desktop doesn't have. */
class DeviceTest {
    private val s = Substitutes()
    private val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, null)
    @After fun done() = s.close()

    private fun file(name: String, bytes: ByteArray) = File(s.root, name).apply { writeBytes(bytes) }.toPath()

    @Test fun `own files are refused when shared in, the person's are not (CS-30)`() {
        val d = DesktopDevice(folders)
        assertTrue(d.desktop)
        val mine = folders.files.resolve("servers.json").also { Files.writeString(it, "{}") }
        val theirs = file("notes.txt", "x".toByteArray())
        assertTrue(d.ownFile(mine.toUri().toString()))
        assertTrue(d.ownFile(mine.toString()))
        assertFalse(d.ownFile(theirs.toUri().toString()))
        // A link the person made that leads into the app's folder is the app's.
        val link = File(s.root, "innocent.json").toPath().also { Files.createSymbolicLink(it, mine) }
        assertTrue(d.ownFile(link.toUri().toString()))
        // What isn't a file the person handed over can't be read, so it is refused.
        assertTrue(d.ownFile("content://nebrio.files/x"))
        assertTrue(d.ownFile("https://example.com/a.png"))
        assertFalse(d.ownFile("pasted:0a1b2c.png"))
        assertTrue(d.ownFile("pasted:../servers.json"))
        assertTrue(d.freeBytes() > 0)
    }

    @Test fun `a chosen file is copied before it is sent, and read by offset`() = runBlocking {
        val c = LocalCopies(folders)
        val src = file("report.pdf", ByteArray(10_000) { it.toByte() })
        val ref = LocalCopies.refOf(src, picture = false)
        assertEquals("application/pdf", ref.contentType)
        assertEquals(LocalFileRef.Kind.File, ref.kind)
        val ready = c.prepare(ref)!!
        assertTrue(ready.ref.startsWith("copy:"))
        Files.write(src, "changed afterwards".toByteArray())   // what is sent is what was attached
        assertEquals(10_000L, c.length(ready.ref))
        assertArrayEquals(ByteArray(100) { (it + 500).toByte() }, c.read(ready.ref, 500, 100))
        assertEquals(0, c.read(ready.ref, 20_000, 100).size)
        assertEquals("rw-------", java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(folders.copies.resolve(ready.ref.removePrefix("copy:")))))
        assertEquals(ready, c.prepare(ready))
        assertNull(c.prepare(LocalFileRef(File(s.root, "gone.txt").toURI().toString(), "gone.txt", "text/plain", LocalFileRef.Kind.File)))
        assertNull(c.length("copy:../../etc/passwd"))
    }

    @Test fun `a photo is made 2,576 pixels on its long side, a screenshot stays sharp`() = runBlocking {
        val c = LocalCopies(folders)
        val big = File(s.root, "IMG_0001.jpg").also { ImageIO.write(BufferedImage(4000, 3000, BufferedImage.TYPE_INT_RGB), "jpeg", it) }.toPath()
        val photo = LocalCopies.refOf(big, picture = true)
        assertEquals(LocalFileRef.Kind.Photo, photo.kind)
        val ready = c.prepare(photo)!!
        val img = ImageIO.read(folders.copies.resolve(ready.ref.removePrefix("copy:")).toFile())
        assertEquals(2576, img.width); assertEquals(1932, img.height)
        val shot = File(s.root, "screen.png").also { ImageIO.write(BufferedImage(3000, 2000, BufferedImage.TYPE_INT_RGB), "png", it) }.toPath()
        val sharp = c.prepare(LocalCopies.refOf(shot, picture = true))!!
        assertEquals(LocalFileRef.Kind.File, sharp.kind)
        assertEquals(3000, ImageIO.read(folders.copies.resolve(sharp.ref.removePrefix("copy:")).toFile()).width)
    }

    @Test fun `old copies are tidied, new ones stay`() {
        val c = LocalCopies(folders)
        val old = folders.copies.resolve("aa").also { Files.writeString(it, "x"); Files.setLastModifiedTime(it, java.nio.file.attribute.FileTime.fromMillis(0)) }
        val new = folders.copies.resolve("bb").also { Files.writeString(it, "y") }
        c.tidy()
        assertFalse(Files.exists(old)); assertTrue(Files.exists(new))
    }

    private class Files_(private val list: List<File>) : Transferable {
        override fun getTransferDataFlavors() = arrayOf(DataFlavor.javaFileListFlavor)
        override fun isDataFlavorSupported(f: DataFlavor) = f == DataFlavor.javaFileListFlavor
        override fun getTransferData(f: DataFlavor): Any = list
    }
    private class Picture(private val img: java.awt.Image) : Transferable {
        override fun getTransferDataFlavors() = arrayOf(DataFlavor.imageFlavor)
        override fun isDataFlavorSupported(f: DataFlavor) = f == DataFlavor.imageFlavor
        override fun getTransferData(f: DataFlavor): Any = img
    }
    private class UriList(private val text: String) : Transferable {
        val flavor = DataFlavor("text/uri-list;class=java.lang.String")
        override fun getTransferDataFlavors() = arrayOf(flavor)
        override fun isDataFlavorSupported(f: DataFlavor) = f == flavor
        override fun getTransferData(f: DataFlavor): Any = text
    }

    @Test fun `dropped files, a file manager's list, a pasted picture, words and a pairing link`() {
        val c = LocalCopies(folders)
        val a = file("a.txt", "a".toByteArray()).toFile()
        val dropped = Arrivals.of(Files_(listOf(a, File(s.root, "missing"))), c, SharedFile.How.Dropped) as Incoming.Share
        assertEquals(listOf(a.toPath().toUri().toString()), dropped.files.map { it.uri })
        assertEquals(Arrivals.OfferedBy, dropped.files.single().offeredBy)
        assertNull("nothing chosen for the person (CS-31)", dropped.text)
        assertEquals("the core is told it was dropped", SharedFile.How.Dropped, dropped.files.single().how)
        val listed = Arrivals.of(UriList("# a comment\r\n${a.toURI()}\r\nhttps://example.com/x\r\n"), c, SharedFile.How.Dropped) as Incoming.Share
        assertEquals(1, listed.files.size)
        val pasted = Arrivals.of(Picture(BufferedImage(20, 10, BufferedImage.TYPE_INT_ARGB)), c, SharedFile.How.Pasted) as Incoming.Share
        val ref = pasted.files.single().uri
        assertEquals("a pasted picture is sent as a picture", SharedFile.How.Pasted, pasted.files.single().how)
        assertTrue(ref.startsWith("pasted:"))
        assertEquals(20, ImageIO.read(folders.pasted.resolve(ref.removePrefix("pasted:")).toFile()).width)
        assertFalse(DesktopDevice(folders).ownFile(ref))
        assertEquals(Incoming.Share("look at this", emptyList()), Arrivals.of(StringSelection("look at this"), c, SharedFile.How.Pasted))
        val link = "nebrio://join#speaks=1&proof=${"a".repeat(64)}&code=FJ6DW-X3BV6-Z3OBS-QLVWG-67M4K&at=172.26.3.20:6327&name=attic-box"
        assertTrue(Arrivals.ofText("pair with $link please") is Incoming.Link)
        assertNull(Arrivals.of(StringSelection("   "), c, SharedFile.How.Pasted))
        assertEquals(Incoming.Link(link), Arrivals.ofText("  $link \n"))
    }

    /** One thing offered in several forms at once, as programs do. */
    private class Forms(private vararg val forms: java.awt.datatransfer.Transferable) : java.awt.datatransfer.Transferable {
        override fun getTransferDataFlavors() = forms.flatMap { it.transferDataFlavors.toList() }.toTypedArray()
        override fun isDataFlavorSupported(f: DataFlavor) = forms.any { it.isDataFlavorSupported(f) }
        override fun getTransferData(f: DataFlavor): Any = forms.first { it.isDataFlavorSupported(f) }.getTransferData(f)
    }

    @Test fun `of several forms the one that was meant is taken, and a paste the window has no use for is the box's`() {
        val c = LocalCopies(folders)
        val a = file("a.txt", "a".toByteArray()).toFile()
        val picture = Picture(BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB))
        fun names(i: Incoming?) = (i as? Incoming.Share)?.files.orEmpty().map { it.type }
        // A picture out of a page with its address; cells of a table with a picture of themselves.
        assertEquals(listOf("image/png"), names(Arrivals.of(Forms(picture, StringSelection("https://example.com/x.png")), c, SharedFile.How.Dropped)))
        assertNull(Arrivals.pasted(Forms(picture, StringSelection("a\tb")), c))
        assertEquals(Incoming.Share("a\tb", emptyList()), Arrivals.of(Forms(picture, StringSelection("a\tb")), c, SharedFile.How.Pasted))
        // A file copied in a file manager brings its path as words; a folder is nothing to send, and its path is.
        assertEquals(1, names(Arrivals.pasted(Forms(Files_(listOf(a)), StringSelection(a.path)), c)).size)
        assertNull(Arrivals.pasted(Forms(Files_(listOf(s.root)), StringSelection(s.root.path)), c))
        assertEquals(listOf("image/png"), names(Arrivals.pasted(picture, c)))
        assertNull(Arrivals.pasted(StringSelection("words go to the field"), c))
        assertTrue(Arrivals.mayBeFiles(Files_(listOf(a)).transferDataFlavors)); assertTrue(Arrivals.mayBeFiles(UriList("").transferDataFlavors))
        assertFalse(Arrivals.mayBeFiles(StringSelection("x").transferDataFlavors))
    }

    @Test fun `the clipboard, copied and read`() {
        val clip = java.awt.datatransfer.Clipboard("test")
        val c = DesktopClipboard { clip }
        assertNull(c.text())
        c.copy("npm test"); assertEquals("npm test", c.text())
        assertNull(DesktopClipboard { null }.text())
        DesktopClipboard { null }.copy("nowhere")
    }

    @Test fun `the browser gets only web addresses, by the system's opener`() {
        s.script("xdg-open", "exit 0")
        val o = Opener(s.programs())
        assertTrue(o.browse("https://example.com/sign-in?x=1"))
        assertFalse(o.browse("file:///etc/passwd"))
        assertFalse(o.browse("-x https://evil"))
        assertFalse(o.browse("javascript:alert(1)"))
        assertEquals(listOf("https://example.com/sign-in?x=1"), s.calls("xdg-open"))
        s.mode("xdg-open", "fail"); s.script("xdg-open", "[ \"\$mode\" = fail ] && exit 4; exit 0")
        assertFalse(o.browse("https://example.com/"))
        assertFalse(Opener(Substitutes().also { it.close() }.programs()).browse("https://example.com/"))   // no opener at all
    }

    @Test fun `an opener that stays is left alone, not stopped`() {
        s.script("xdg-open", "echo \$\$ > \"\$S/pid\"; sleep 30")
        val t0 = System.nanoTime()
        assertTrue(Opener(s.programs()).browse("https://example.com/"))
        assertTrue(System.nanoTime() - t0 < 8_000_000_000L)
        val pid = File(s.state, "pid").readText().trim().toLong()
        val h = ProcessHandle.of(pid)
        assertTrue("left running", h.map { it.isAlive }.orElse(false))
        h.ifPresent { p -> p.descendants().forEach { it.destroyForcibly() }; p.destroyForcibly() }   // the test tidies its own
    }

    @Test fun `macOS and Windows open with their own programs`() {
        s.script("open", "exit 0"); s.script("rundll32", "exit 0"); s.script("explorer", "exit 1")
        assertTrue(Opener(s.programs(SystemKind.Mac)).browse("https://a.test/"))
        assertTrue(Opener(s.programs(SystemKind.Windows)).browse("https://a.test/"))
        val f = file("x.txt", byteArrayOf(1))
        assertTrue(Opener(s.programs(SystemKind.Mac)).reveal(f))
        assertTrue(Opener(s.programs(SystemKind.Windows)).reveal(f))
        assertEquals(listOf("https://a.test/", "-R $f"), s.calls("open"))
        assertEquals(listOf("/select,$f"), s.calls("explorer"))
    }

    @Test fun `a download handed on - shown in Downloads, opened, saved where chosen, its folder opened`() {
        s.script("gdbus", "exit 0"); s.script("xdg-open", "exit 0")
        val downloads = File(s.root, "Downloads").toPath()
        val chosen = File(s.root, "chosen/report.txt").toPath().also { Files.createDirectories(it.parent) }
        val out = DesktopOutside(folders, Opener(s.programs()), downloads) { name -> assertEquals("report.txt", name); chosen }
        Files.writeString(folders.blobs.resolve("dl-01"), "the report")
        assertTrue(out.hand("dl-01", "report.txt", "text/plain", Download.Purpose.Share))
        assertTrue(out.hand("dl-01", "../../report.txt", "text/plain", Download.Purpose.Share))
        assertEquals(setOf("report.txt", "report (1).txt"), downloads.toFile().list()!!.toSet())
        assertTrue(s.calls("gdbus").size == 2 && s.calls("gdbus").all { it.contains("ShowItems") })
        assertTrue(out.hand("dl-01", "report.txt", "text/plain", Download.Purpose.OpenIn))
        assertTrue(s.calls("xdg-open").single().endsWith("report (2).txt"))
        assertTrue(out.hand("dl-01", "report.txt", "text/plain", Download.Purpose.Save))
        assertEquals("the report", Files.readString(chosen))
        out.openFolderOf("dl-01")
        assertTrue(s.calls("gdbus").last().contains(chosen.toUri().toASCIIString()))
        assertFalse("the save dialog cancelled", DesktopOutside(folders, Opener(s.programs()), downloads) { null }.hand("dl-01", "r.txt", null, Download.Purpose.Save))
        assertFalse(out.hand("dl-missing", "r.txt", null, Download.Purpose.Share))
        assertFalse(out.hand("../files/servers.json", "r.txt", null, Download.Purpose.Share))
    }

    @Test fun `the debug log's folder - a folder that isn't a file is opened as itself`() {
        s.script("xdg-open", "exit 0"); s.script("gdbus", "exit 1")
        assertTrue(Opener(s.programs()).reveal(folders.blobs))
        assertEquals(listOf(folders.blobs.toString()), s.calls("xdg-open"))
        assertTrue(s.calls("gdbus").isEmpty())
        Files.writeString(folders.blobs.resolve("debug-log.txt"), "x")
        DesktopOutside(folders, Opener(s.programs()), folders.root).openFolderOf("debug-log.txt")
        assertEquals(1, s.calls("gdbus").size)   // the file manager refused: its folder is opened instead
        assertEquals(folders.blobs.toString(), s.calls("xdg-open").last())
    }

    @Test fun `names from a server are made safe as file names`() {
        assertEquals("passwd", DesktopOutside.cleanName("../../etc/passwd"))
        assertEquals("a b.txt", DesktopOutside.cleanName("a\u0000 b.txt"))
        assertEquals("_CON.txt", DesktopOutside.cleanName("CON.txt"))
        assertEquals("download", DesktopOutside.cleanName("..."))
        assertEquals("bashrc", DesktopOutside.cleanName(".bashrc"))
        assertEquals("ab.txt", DesktopOutside.cleanName("a<>:\"|?*b.txt"))
    }

    @Test fun `the Downloads folder the system names`() {
        val d = File(s.root, "Téléchargements").apply { mkdirs() }
        s.script("xdg-user-dir", "echo '${d.absolutePath}'")
        assertEquals(d.toPath(), DesktopOutside.downloadsFolder(s.programs(), s.root.absolutePath))
        s.script("xdg-user-dir", "echo 'not a path'")
        assertEquals(s.root.toPath(), DesktopOutside.downloadsFolder(s.programs(), s.root.absolutePath))
    }

    @Test fun `saving a finished download waits for the person without holding a thread`() = runBlocking {
        val downloads = File(s.root, "Downloads").toPath()
        val chosen = File(s.root, "chosen/r.txt").toPath().also { Files.createDirectories(it.parent) }
        val answer = kotlinx.coroutines.CompletableDeferred<java.nio.file.Path?>()
        val out = DesktopOutside(folders, Opener(s.programs()), downloads) { name -> assertEquals("r.txt", name); answer.await() }
        Files.writeString(folders.blobs.resolve("dl-02"), "kept")
        val saving = async(kotlinx.coroutines.Dispatchers.Default) { out.handOver("dl-02", "../r.txt", null, Download.Purpose.Save) }
        kotlinx.coroutines.delay(100)
        assertFalse("still asking the person", saving.isCompleted)
        answer.complete(chosen)
        assertTrue(saving.await())
        assertEquals("kept", Files.readString(chosen))
        assertFalse("cancelled", DesktopOutside(folders, Opener(s.programs()), downloads) { null }.handOver("dl-02", "r.txt", null, Download.Purpose.Save))
    }

    @Test fun `starting with the computer is the Device's, asked of the system`() {
        val home = File(s.root, "home").apply { mkdirs() }
        val places = SystemPlaces(s.programs(SystemKind.Linux), "/opt/nebrio-desktop/bin/nebrio-desktop", SystemFolders(SystemKind.Linux, emptyMap(), home.path))
        val d = DesktopDevice(folders, places = places)
        assertTrue(d.canStartWithComputer); assertFalse(d.startsWithComputer)
        assertTrue(d.startWithComputer(true)); assertTrue(d.startsWithComputer)
        assertTrue("the tray's menu sees the same", places.startsWithComputer())
        assertTrue(d.startWithComputer(false)); assertFalse(d.startsWithComputer)
        val built = DesktopDevice(folders, places = SystemPlaces(s.programs(SystemKind.Linux), null, SystemFolders(SystemKind.Linux, emptyMap(), home.path)))
        assertFalse("run from a build: not offered", built.canStartWithComputer)
        assertFalse(DesktopDevice(folders).canStartWithComputer)
    }

    @Test fun `what the system holds back is read, and mended in its settings`() {
        s.script("gsettings", "echo false")
        s.script("gnome-control-center", "exit 0")
        val n = DesktopNotifications(trayAvailable = true, programs = s.programs(SystemKind.Linux))
        assertEquals(emptySet<SystemHold>(), n.holds.value)
        n.recheck()
        assertEquals(setOf(SystemHold.NotificationsHeld), n.holds.value)
        n.openMend(SystemHold.NotificationsHeld)
        eventually("opened") { s.calls("gnome-control-center") == listOf("notifications") }
        s.script("gsettings", "echo true")
        n.recheck()
        assertEquals(emptySet<SystemHold>(), n.holds.value)
        // Without a tray no alert can be held back; macOS can't be read: nothing is claimed.
        s.script("gsettings", "echo false")
        assertEquals(emptySet<SystemHold>(), DesktopNotifications(false, s.programs(SystemKind.Linux)).also { it.recheck() }.holds.value)
        assertEquals(emptySet<SystemHold>(), DesktopNotifications(true, s.programs(SystemKind.Mac)).also { it.recheck() }.holds.value)
    }

    @Test fun `no camera, no installing its own update, notifications need no asking`() = runBlocking {
        assertEquals(CameraState.None, CameraAbsent.state.value)
        assertEquals(CameraState.None, CameraAbsent.ask())
        val i = DesktopInstaller()
        assertFalse(i.canInstallApps())
        assertNull(i.inspect("app-1.apk"))
        assertTrue(i.install("app-1.apk") is InstallEnd.Failed)
        val n = DesktopNotifications(trayAvailable = false)
        assertFalse(n.needAsking); assertTrue(n.ask()); assertFalse(n.trayAvailable)
        assertNotNull(LocalCopies.pathOf("/abs/path"))
        assertNull(LocalCopies.pathOf("relative/path"))
    }
}
