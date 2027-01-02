package nebrio.app

import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.talk.FileTarget
import nebrio.talk.PrivateKind
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The ways to a file or a folder of a computer: from a session, from Home, from what a chat names, and by walking
 * there. Where there is no way, the reason stands in its place. On the whole [App].
 */
class FilesAndFoldersTest {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private val tariffs = SessionId("e0a3f5c2-tariffs")
    private fun chatWith(b: Bed, vararg extra: JsonObject) = b.answer("chat.follow") { _ ->
        b.ok("chat.follow.answer").copyDeep().also { o -> (o.a("entries").items).addAll(extra.toList()) }
    }
    private fun tool(id: String, order: Long, tool: String, work: String, summary: String, path: String? = null) = jobj("kind" to jstr("tool"), "id" to jstr(id),
        "order" to jnum(order), "tool" to jstr(tool), "work" to jstr(work), "summary" to jobj("text" to jstr(summary), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)),
        "state" to jstr("succeeded")).also { o -> if (path != null) o.members["change"] = jobj("path" to jstr(path), "added" to jnum(3), "removed" to jnum(0), "hunks" to jarr(), "cut" to jbool(false)) }

    @Test fun `the files of a session's folder - from the session, from its card on Home, and where a folder asks first, the page that asks`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("offered") { sc.picture.value.files.can }
            sc.openFiles()
            eventually("the folder screen") { b.home.nav.now.value == LastScreen.Screen.Folder(b.key, "/home/priya/code/choirbook") }
            val f = b.app.folder(b.key, "/home/priya/code/choirbook")
            eventually("listed") { f.picture.value.rows.isNotEmpty() }
            assertEquals("/home/priya/code/choirbook", b.requestsOf("files.list").last().s("path"))
            // Beside the projects folder it is offered as well: the page asks, since that is where the wish to look is.
            val t = b.app.session(b.key, tariffs)
            eventually("offered there too") { t.picture.value.files.can }
            // From a card on Home, whatever is or isn't in the field above the list.
            val home = b.home.home
            fun item(id: SessionId): nebrio.home.MenuItem { home.longPress(b.key, id); eventually("menu") { home.picture.value.menu?.sessionId == id }; return home.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Files } }
            home.choose(item(SessionId("77aa01c4-spokes")))
            eventually("spokes's folder") { b.home.nav.now.value == LastScreen.Screen.Folder(b.key, "/srv/spokes") }
            assertTrue("beside the projects folder too", item(tariffs).available)
            home.closeMenu()
            // Not connected: nothing is offered.
            b.g.refuse(); b.live.drop()
            eventually("offline") { !sc.picture.value.header.live }
            eventually("no longer on offer") { !sc.picture.value.files.can }
            assertEquals(Words.notConnectedNothingSent("attic-box"), sc.picture.value.files.why)
            assertEquals(nebrio.home.WordsHome.notConnectedNow("attic-box"), item(choirbook).why)
        }
    }

    @Test fun `a file named in a chat opens - read or written in a step, a plan, a file the person sent, a picture's path in a reply - and why not`() {
        Bed().use { b ->
            chatWith(b,
                tool("e-p1", 30000, "Write", "write", "Wrote ~/.claude/plans/tidy-importer.md", "/home/priya/.claude/plans/tidy-importer.md"),
                jobj("kind" to jstr("person"), "id" to jstr("e-u2"), "order" to jnum(31000), "text" to jstr("and this one"), "from" to jstr("phone"),
                    "attachments" to jarr(jobj("kind" to jstr("server_file"), "path" to jstr("/home/priya/code/choirbook/docs/shot.png"), "name" to jstr("shot.png")))),
                jobj("kind" to jstr("reply"), "id" to jstr("e-r9"), "order" to jnum(32000), "markdown" to jstr("See /home/priya/code/choirbook/out/chart.png"), "writing" to jbool(false)))
            val sc = b.app.session(b.key, choirbook)
            eventually("the chat") { sc.picture.value.chat.rows.any { it.id == "e-r9" } }
            val steps = sc.picture.value.chat.rows.flatMap { r -> if (r is nebrio.talk.ChatRow.Folded) r.steps else listOfNotNull(r as? nebrio.talk.ChatRow.Step) }
            val read = steps.first { it.id == "ln-3" }.opens ?: throw AssertionError("a read step names no file")
            assertEquals(FileTarget.OnComputer("/home/priya/code/choirbook/data/voices.csv"), read.target)
            assertTrue(read.offer.can)
            val edit = steps.first { it.id == "ln-4" }.opens!!
            assertEquals(FileTarget.OnComputer("/home/priya/code/choirbook/src/booklets.ts"), edit.target)
            assertNull("a command names no file", steps.first { it.id == "ln-5" }.opens)
            val plan = steps.first { it.id == "e-p1" }.opens!!
            assertEquals(FileTarget.Plan(AgentKind.ClaudeCode, "tidy-importer.md"), plan.target)
            // The person's files: an upload can't be fetched back from the computer; a file on the computer opens.
            val persons = sc.picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Person>()
            val upload = persons.first { it.id == "ln-1" }.files.single()
            assertEquals("music-stand.jpg", upload.name); assertTrue(upload.picture); assertFalse(upload.offer.can)
            assertEquals(Words.uploadNotOpenable(), upload.offer.why)
            val shot = persons.first { it.id == "e-u2" }.files.single()
            assertTrue(shot.picture); assertTrue(shot.offer.can)

            // Opening: the viewer, on the right file, from the chat.
            sc.chat.openFile(edit)
            eventually("the viewer") { b.m.viewing.value?.screen?.path == "/home/priya/code/choirbook/src/booklets.ts" }
            eventually("asked") { b.requestsOf("files.open").any { it.s("path") == "/home/priya/code/choirbook/src/booklets.ts" && it.s("sessionId") == choirbook.value } }
            b.m.closeViewer()
            assertNull(b.m.viewing.value)
            sc.chat.openFile(plan)
            eventually("the plan, view only") { b.requestsOf("files.view_private").any { it.s("kind") == "plan" && it.s("name") == "tidy-importer.md" } }
            assertNotNull(b.m.viewing.value!!.screen.picture.value.viewOnlyNote)
            sc.chat.openFile(shot)
            eventually("the picture") { b.requestsOf("files.open").any { it.s("path") == "/home/priya/code/choirbook/docs/shot.png" } }
            sc.chat.openFile(upload)
            never("an upload isn't asked for") { b.m.viewing.value?.screen?.path?.contains("music-stand") == true }
            // A picture's path in a reply: asked first as any link, then shown as a picture.
            sc.chat.link("/home/priya/code/choirbook/out/chart.png")
            eventually("checked") { sc.picture.value.chat.link != null }
            sc.chat.openLink()
            eventually("the picture") { b.requestsOf("files.open").any { it.s("path") == "/home/priya/code/choirbook/out/chart.png" } }
            assertEquals("/home/priya/code/choirbook/out/chart.png", b.m.viewing.value!!.screen.path)
            // Not connected: why, and nothing opens.
            b.g.refuse(); b.live.drop()
            eventually("no longer on offer") { !(sc.picture.value.chat.rows.flatMap { r -> if (r is nebrio.talk.ChatRow.Folded) r.steps else listOfNotNull(r as? nebrio.talk.ChatRow.Step) }.first { it.id == "ln-4" }.opens!!.offer.can) }
        }
    }

    @Test fun `a session lists its plans and its scratch files by name, as far as the contract tells them, and each opens`() {
        Bed().use { b ->
            chatWith(b,
                tool("e-p1", 30000, "Write", "write", "Wrote ~/.claude/plans/tidy-importer.md", "/home/priya/.claude/plans/tidy-importer.md"),
                tool("e-p2", 30100, "Edit", "edit", "Edited ~/.claude/plans/tidy-importer.md", "/home/priya/.claude/plans/tidy-importer.md"),
                tool("e-s1", 30200, "Write", "write", "Wrote shot.png", "/home/priya/.claude/jobs/77aa01c4/tmp/shot.png"),
                tool("e-s2", 30300, "Write", "write", "Wrote notes.txt", "/home/priya/.claude/jobs/77aa01c4/tmp/notes.txt"))
            val sc = b.app.session(b.key, choirbook)
            eventually("the chat") { sc.picture.value.chat.rows.isNotEmpty() && sc.picture.value.privateFiles.plans.isNotEmpty() }
            val pf = sc.picture.value.privateFiles
            assertEquals("each plan once", listOf("tidy-importer.md"), pf.plans.map { it.name })
            assertEquals("of the scratch folder the server gives pictures alone", listOf("shot.png"), pf.scratch.map { it.name })
            assertTrue(pf.scratch.single().picture)
            assertTrue(pf.plans.all { it.kind == PrivateKind.Plan } && pf.scratch.all { it.kind == PrivateKind.Scratch })
            assertEquals("what can't be known is said", Words.privateFilesNote(), pf.note)
            assertTrue(pf.plans.single().offer.can)
            sc.openPrivate(pf.scratch.first())
            eventually("the scratch picture, view only") { b.requestsOf("files.view_private").any { it.s("kind") == "scratch_picture" && it.s("name") == "shot.png" } }
            eventually("in the viewer") { b.m.viewing.value != null }
            b.m.closeViewer()
            sc.openPrivate(pf.plans.single())
            eventually("the plan") { b.requestsOf("files.view_private").any { it.s("kind") == "plan" && it.s("name") == "tidy-importer.md" } }
            // A session whose chat names none says so.
            val l = b.app.session(b.key, spokes)
            eventually("spokes's chat") { l.picture.value.chat.rows.isNotEmpty() }
            assertNotNull(l.picture.value.privateFiles.note)
        }
    }

    @Test fun `a folder for a new session by walking or typing a path, hidden ones if wanted`() {
        Bed().use { b ->
            val sheet = b.app.talk.sheet
            b.app.talk.newSessions.begin(b.key, null, "fix it", emptyList())
            eventually("open") { sheet.picture.value?.server == b.key }
            sheet.folderWalk.open()
            eventually("listed") { sheet.picture.value?.walk?.rows?.isNotEmpty() == true }
            val first = b.requestsOf("files.list").last()
            assertEquals("projects", first.s("root")); assertEquals(true, (first.members["foldersOnly"] as nebrio.model.wire.JsonBool).value)
            val w = sheet.picture.value!!.walk!!
            assertEquals(listOf(".git", "data", "elsewhere", "keys"), w.rows.map { it.name })
            assertFalse(w.rows.first { it.name == "keys" }.offer.can)
            assertEquals(WordsTalkFrame.walkChooseFolder, w.chooseLabel)
            sheet.folderWalk.showHidden(true)
            eventually("hidden asked") { (b.requestsOf("files.list").last().members["hidden"] as nebrio.model.wire.JsonBool).value }
            assertTrue(sheet.picture.value!!.walk!!.hidden)
            sheet.folderWalk.into("data")
            eventually("into") { b.requestsOf("files.list").last().s("path") == "/home/priya/code/choirbook/data" }
            sheet.folderWalk.type("/home/priya/code/ferry")
            sheet.folderWalk.go()
            eventually("typed") { b.requestsOf("files.list").last().s("path") == "/home/priya/code/ferry" }
            eventually("there") { sheet.picture.value!!.walk!!.press == nebrio.talk.Press.Idle }
            sheet.folderWalk.choose()
            eventually("chosen") { sheet.picture.value!!.folder == "/home/priya/code/choirbook" && sheet.picture.value!!.walk == null }
            // A folder no device may see: why.
            sheet.folderWalk.open()
            b.refuse("files.list") { jobj("cause" to jstr("file_refused"), "says" to jstr("Outside the permitted folders."), "retry" to jstr("no"),
                "file" to jobj("why" to jstr("out_of_reach"))) }
            sheet.folderWalk.type("/etc"); sheet.folderWalk.go()
            eventually("why") { sheet.picture.value!!.walk!!.note != null }
            assertTrue(sheet.picture.value!!.walk!!.note!!.isNotBlank())
            sheet.folderWalk.close()
            eventually("closed") { sheet.picture.value!!.walk == null }
        }
    }

    @Test fun `several files of the computer's attached at once, never one kept back`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            val walk = sc.box.computerFiles
            walk.open()
            eventually("listed") { sc.picture.value.box.walk?.rows?.isNotEmpty() == true }
            val req = b.requestsOf("files.list").last()
            assertEquals("/home/priya/code/choirbook", req.s("path")); assertEquals(choirbook.value, req.s("sessionId"))
            assertEquals(false, (req.members["foldersOnly"] as nebrio.model.wire.JsonBool).value)
            val rows = sc.picture.value.box.walk!!.rows
            assertFalse(rows.first { it.name == ".env" }.offer.can)
            assertEquals(WordsTalkFrame.walkAttach(0), sc.picture.value.box.walk!!.chooseLabel)
            walk.pick(".env")
            walk.pick(".env.example"); walk.pick("README.md")
            eventually("two picked") { sc.picture.value.box.walk!!.picked == 2 }
            assertEquals(WordsTalkFrame.walkAttach(2), sc.picture.value.box.walk!!.chooseLabel)
            walk.choose()
            eventually("attached") { sc.picture.value.box.attachments.size == 2 && sc.picture.value.box.walk == null }
            assertEquals(listOf(".env.example", "README.md"), sc.picture.value.box.attachments.map { it.name })
            sc.box.type("look at these"); sc.box.send()
            eventually("sent naming both") { b.requestsOf("message.send").any { it.s("text") == "look at these" } }
            val att = b.requestsOf("message.send").first { it.s("text") == "look at these" }.a("attachments").items.map { (it as JsonObject).s("path") }
            assertEquals(listOf("/home/priya/code/choirbook/.env.example", "/home/priya/code/choirbook/README.md"), att)
        }
    }
}
