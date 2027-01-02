package nebrio.together

import nebrio.changes.DiffShown
import nebrio.manage.ListedFile
import nebrio.manage.FileShown
import nebrio.manage.FolderScreen
import nebrio.model.common.AgentKind
import nebrio.model.sessions.Place
import nebrio.model.wire.OpenWeb
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The files of a computer, what a session changed, its terminal, and a page looked at from the phone. */
class FilesTest : Bed() {
    private fun png(w: Int, rgb: Int): ByteArray = java.io.ByteArrayOutputStream().also { o ->
        javax.imageio.ImageIO.write(java.awt.image.BufferedImage(w, w, java.awt.image.BufferedImage.TYPE_INT_RGB).also { i -> for (x in 0 until w) for (y in 0 until w) i.setRGB(x, y, rgb) }, "png", o)
    }.toByteArray()
    private fun FolderScreen.row(name: String): ListedFile {
        eventually("$name in the folder", more = { "${picture.value}" }) { picture.value.rows.any { it.name == name } }
        return picture.value.rows.first { it.name == name }
    }

    @Test fun `folders are walked, files read, looked at and downloaded, keys stay closed`() {
        val h = host(); val p = phone(); val key = p.pair(h)
        val dir = h.project("shop", "notes.md" to "# Notes\n\nBuy *nails*.\n", "a.txt" to "one\ntwo\n", ".env" to "KEY=1\n", "src/deep/x.kt" to "val x = 1\n", ".cache/x" to "x")
        File(dir, "sign.png").writeBytes(png(8, 0x336699))
        val folder = p.app.manage.folder(key, root = "projects")
        assertTrue(folder.open(folder.row("shop")) is FolderScreen.Opened.Folder)
        folder.row("notes.md")
        assertEquals("folders first", "src", folder.picture.value.rows.first().name)
        assertTrue(folder.picture.value.rows.none { it.name == ".cache" })
        folder.showHidden(true); folder.row(".cache")
        assertTrue("a file with keys is there and locked: ${folder.row(".env")}", folder.row(".env").let { it.locked && it.lockedWhy != null })
        // The text, the page, the picture.
        val note = p.app.manage.file(key, "${dir.path}/notes.md")
        eventually("the note", more = { "${note.picture.value}" }) { (note.picture.value.shown as? FileShown.Text)?.let { it.markdown && "# Notes" in it.lines } == true }
        val pic = p.app.manage.file(key, "${dir.path}/sign.png")
        eventually("the picture", more = { "${pic.picture.value}" }) { (pic.picture.value.shown as? FileShown.Picture)?.blob != null }
        assertArrayEquals(File(dir, "sign.png").readBytes(), p.blobs.read((pic.picture.value.shown as FileShown.Picture).blob!!))
        // Refused, with the server's reason.
        val shut = p.app.manage.file(key, "${dir.path}/.env")
        eventually("refused", more = { "${shut.picture.value}" }) { shut.picture.value.shown is FileShown.Refused }
        // Downloaded, whole.
        val file = p.app.manage.file(key, "${dir.path}/a.txt")
        eventually("the text") { file.picture.value.shown is FileShown.Text }
        file.handOn(nebrio.model.files.Download.Purpose.entries.first())
        eventually("the download", more = { "${p.app.manage.downloads.rows.value}" }) { p.app.manage.downloads.all.value.singleOrNull()?.download?.state.toString().contains("Done") }
        listOf(note, pic, shut, file).forEach { it.close() }; folder.close()
    }

    @Test fun `plans and a job's scratch files are looked at, and nothing else of the agent's`() {
        val h = host { it.play("claude", play(turn(null, say("Made.")))) }
        val dir = h.project("shop", "a.txt" to "one\n")
        File(h.home, ".claude/plans").mkdirs(); File(h.home, ".claude/plans/quiet-fox.md").writeText("# Plan\n1. Count\n")
        val p = phone(); val key = p.pair(h)
        val plan = p.app.manage.plan(key, AgentKind.ClaudeCode, "quiet-fox.md")
        eventually("the plan", more = { "${plan.picture.value}" }) { (plan.picture.value.shown as? FileShown.Text)?.lines?.contains("1. Count") == true }
        assertTrue(!plan.picture.value.canHandOn)
        val said = h.agent(dir, "--bg", "--name", "maker", "--", "make it")
        eventually("the job", 30, { said }) { p.picture(key).sessions.values.any { it.place == Place.BackgroundJob } }
        val id = p.picture(key).sessions.values.first { it.place == Place.BackgroundJob }.id
        val job = File(h.home, ".claude/jobs").listFiles()!!.first { it.isDirectory }
        File(job, "tmp").mkdirs(); File(job, "tmp/shot.png").writeBytes(png(6, 0x00ff00))
        val shot = p.app.manage.scratch(key, AgentKind.ClaudeCode, "shot.png", id)
        eventually("the picture from its scratch folder", more = { "${shot.picture.value}" }) { (shot.picture.value.shown as? FileShown.Picture)?.blob != null }
        assertArrayEquals(File(job, "tmp/shot.png").readBytes(), p.blobs.read((shot.picture.value.shown as FileShown.Picture).blob!!))
        val none = p.app.manage.plan(key, AgentKind.ClaudeCode, "../settings.json")
        eventually("refused") { none.picture.value.shown is FileShown.Refused }
        listOf(plan, shot, none).forEach { it.close() }
    }

    @Test fun `what a session changed is followed, compared and asked to be committed`() {
        val h = host { h -> h.play("claude", play(turn(null, obj("edit" to obj("path" to "a.txt", "before" to "one", "after" to "two")), say("Changed.")))) }
        val texts = mapOf("a.txt" to "one\nmore\n".toByteArray(), "b.txt" to "b\n".toByteArray())
        val dir = h.repo("shop", "one" to texts, "a logo" to texts + ("logo.png" to png(4, 0xff0000)))
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, dir.path, "change it") { it.pickCaution(nebrio.model.accounts.Caution.AcceptEdits) }
        s.shows("done") { says("Changed.") }
        val c = p.app.changes(key, s.sessionId.value)
        eventually("what the session changed", more = { "${c.picture.value}" }) { c.picture.value.places.singleOrNull()?.ofSession?.lines?.singleOrNull()?.path == "a.txt" }
        assertEquals("main", c.picture.value.places.single().facts?.branch)
        c.open(c.picture.value.places.single().ofSession!!.lines.single().key)
        eventually("the comparison", more = { "${c.picture.value.diff}" }) { (c.picture.value.diff?.shown as? DiffShown.Text)?.lines?.any { it.text == "two" } == true }
        c.closeDiff()
        // It moves while it is looked at: a file changed at the computer comes by itself.
        File(dir, "b.txt").writeText("b\nc\n"); File(dir, "logo.png").writeBytes(png(4, 0x0000ff))
        eventually("the others too", 30, { "${c.picture.value}" }) { c.picture.value.places.single().uncommitted?.lines?.map { it.path }?.containsAll(listOf("a.txt", "b.txt", "logo.png")) == true }
        c.open(c.picture.value.places.single().uncommitted!!.lines.first { it.path == "logo.png" }.key)
        eventually("both pictures", more = { "${c.picture.value.diff}" }) { (c.picture.value.diff?.shown as? DiffShown.Pictures)?.let { it.before.blob != null && it.after.blob != null } == true }
        c.closeDiff()
        c.askToCommit(dir.path)
        s.shows("the wish in the box, unsent") { now.box.text.startsWith("Don't commit yet. Tell me first about a commit of `a.txt`: ") && all<nebrio.talk.ChatRow.Person>().size == 1 }
        c.close()
        val f = p.app.changes(key, dir.path)
        eventually("the project's folder", more = { "${f.picture.value}" }) { f.picture.value.places.singleOrNull()?.uncommitted?.lines?.size == 3 }
        val commit = f.picture.value.places.single().commits!!.lines.first()
        f.openCommit(commit.key); f.openInCommit("logo.png")
        eventually("a file of a commit", more = { "${f.picture.value.diff}" }) { f.picture.value.diff?.shown.let { it is DiffShown.Pictures || it is DiffShown.Says } }
        f.closeCommit()
        f.close()
    }

    @Test fun `the terminal is watched, typed into and ended`() {
        val h = host { h -> h.play("claude", play(turn(null, say("Hello.")), turn("typed there", say("Heard at the terminal.")))) }
        val dir = h.project("shop", "a.txt" to "one\n")
        val p = phone(); val key = p.pair(h); val s = p.begin(key, dir.path, "hello")
        s.shows("rest") { says("Hello.") }
        s.terminal.open()
        eventually("the screen", more = { "${s.terminal.picture.value}" }) { (s.terminal.picture.value as? TerminalPicture.Open)?.lines?.any { it.contains("Hello.") } == true }
        s.terminal.resize(90, 30)
        s.terminal.type("typed there"); Thread.sleep(400); s.terminal.key(TerminalPage.Keys.Enter)
        s.shows("it came from the terminal") { says("Heard at the terminal.") && all<nebrio.talk.ChatRow.Person>().last().let { it.text == "typed there" && it.from != null } }
        eventually("the size the phone has", more = { h.screens().last() }) { (s.terminal.picture.value as TerminalPicture.Open).let { it.cols == 90 && it.rows == 30 } }
        s.terminal.paste("one line\nand another")
        // The program takes a paste in one piece, so nothing of it can be sent off by a line's end: put there without a question.
        eventually("both lines in its box", more = { h.screens().last() }) { h.screens().any { it.contains("one line") && it.contains("and another") } }
        s.terminal.key(TerminalPage.Keys.Escape); s.terminal.key(TerminalPage.Keys.CtrlC); Thread.sleep(500)
        s.terminal.type("/exit"); Thread.sleep(400); s.terminal.key(TerminalPage.Keys.Enter)
        eventually("it ended", 30, { "${s.terminal.picture.value}" }) { s.terminal.picture.value is TerminalPicture.Ended }
        s.shows("and the session with it") { now.changes.pickUp.can }
    }

    @Test fun `a page of a project and a site being made are shown by their own door`() {
        val h = host(Computer(web = true)); val p = phone(); val key = p.pair(h)
        val dir = h.project("site", "index.html" to "<h1>Hello</h1>")
        val page = p.app.manage.webPage(key, OpenWeb.Target.Folder(dir.path)); page.open()
        eventually("an address for the viewer", more = { "${page.picture.value}" }) { page.picture.value.url != null }
        assertTrue(page.picture.value.url!!.startsWith("https://"))
        page.close()
        val own = p.app.manage.webPage(key, OpenWeb.Target.Site(h.port)); own.open()
        eventually("the server's own port is refused", more = { "${own.picture.value}" }) { own.picture.value.let { it.url == null && it.note != null && it.canReopen.not() || it.note?.contains("Nebrio") == true } }
        own.close()
    }
}
