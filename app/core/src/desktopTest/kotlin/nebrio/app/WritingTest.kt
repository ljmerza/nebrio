package nebrio.app

import java.time.Instant
import java.time.LocalDate
import nebrio.manage.testing.Bed
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonArray
import nebrio.platform.KeptOutOfBackups
import nebrio.talk.LocalFileRef
import nebrio.talk.StartSheet
import nebrio.talk.Words
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Writing: to a session, now or later, with the computer there or away, and the first words of a new one. On the whole
 * [App].
 */
class WritingTest {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private fun Bed.sent(): List<String> = requestsOf("message.send").mapNotNull { it.s("text") }
    private fun model(id: String, label: String, purpose: String? = null) = jobj("model" to jobj("id" to jstr(id), "label" to jstr(label)),
        "contextTokens" to jnum(200000), "free" to jbool(false), "hasNewer" to jbool(false)).also { if (purpose != null) it.members["purpose"] = jstr(purpose) }
    private fun longModels(b: Bed) = b.ok("models.list.answer").copyDeep().also { o ->
        o.members["models"] = JsonArray(ArrayList((1..14).map { n -> model("m$n", if (n % 3 == 0) "Sonnet $n" else "Haiku $n", if (n == 4) "For sonnets" else null) }))
    }
    private fun Bed.outboxTexts() = app.connections.server(key)!!.outbox.messages.value.map { it.text }
    /** The app's today: its clock is the test's, not the wall's. */
    private fun today(b: Bed): LocalDate = Instant.ofEpochMilli(b.w.clock.now()).atZone(b.p.device.zone).toLocalDate()

    // ---- a session's box

    @Test fun `a failed upload is tried again by its key, and a key of nothing does nothing`() {
        Bed().use { b ->
            b.p.localFiles.put("ref-1", "hello".toByteArray())
            b.s.uploadRefusals.add(413 to Fixtures.obj("http.refusal~too-large"))
            val sc = b.app.session(b.key, choirbook)
            eventually("shown") { sc.picture.value.header.state != null }
            sc.box.attach(LocalFileRef("ref-1", "a.txt", "text/plain", LocalFileRef.Kind.File))
            eventually("failed") { sc.picture.value.box.attachments.any { it.failed } }
            val key = sc.picture.value.box.attachments.single { it.failed }.key
            sc.box.retryAttachment(key)
            eventually("tried again, and in") { sc.picture.value.box.attachments.size == 1 && sc.picture.value.box.attachments.none { it.failed } }
            sc.box.retryAttachment("local:nothing")
            assertEquals(1, sc.picture.value.box.attachments.size)
        }
    }

    @Test fun `sending later at any day and hour, refused as past, sent at that moment on the computer's clock`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            sc.box.type("later please")
            sc.box.openLater()
            eventually("the picker") { sc.picture.value.box.laterPick != null }
            val p = sc.picture.value.box.laterPick!!
            assertEquals(nebrio.talk.BoxPart.LaterDays, p.days.size)
            assertEquals(Words.laterDay(0, today(b)), p.days[0].label)
            assertEquals(Words.laterDay(1, today(b).plusDays(1)), p.days[1].label)
            assertEquals((0..23).toList(), p.hours); assertEquals((0..55 step 5).toList(), p.minutes)
            // Today at midnight, gone already: refused as past, nothing sent. Midnight has always passed,
            // whatever hour the test's clock starts at.
            val nowAt = Instant.ofEpochMilli(b.w.clock.now()).atZone(b.p.device.zone)
            sc.box.pickLater(0, 0, 0)
            eventually("past") { sc.picture.value.box.laterPick!!.send.why == Words.laterPast() }
            sc.box.sendLater()
            eventually("refused") { sc.picture.value.box.laterPick!!.press == nebrio.talk.Press.Failed(Words.laterPast()) }
            never("nothing sent") { b.sent().contains("later please") }
            sc.box.pickLater(1, 9, 30)
            eventually("tomorrow") { sc.picture.value.box.laterPick!!.send.can }
            assertEquals(Words.laterChosen(1, today(b).plusDays(1), 9, 30), sc.picture.value.box.laterPick!!.chosen)
            sc.box.sendLater()
            eventually("sent for later") { b.sent().contains("later please") }
            val at = nowAt.toLocalDate().plusDays(1).atTime(9, 30).atZone(b.p.device.zone).toInstant().toEpochMilli()
            val later = b.requestsOf("message.send").first { it.s("text") == "later please" }.o("later")
            assertEquals("at", later.s("kind")); assertEquals(at, (later.members["at"] as nebrio.model.wire.JsonNumber).toLongExactOrNull())
            eventually("closed") { sc.picture.value.box.laterPick == null }
        }
    }

    @Test fun `offline before any list was read - what SAFETY names is asked first anyway, nothing else is held back`() {
        Bed().use { b ->
            b.g.refuse(); b.live.drop()
            eventually("away") { b.app.connections.view(b.key)?.value?.live == false }
            val sc = b.app.session(b.key, choirbook)
            sc.box.type("/logout")
            sc.box.send()
            eventually("asked first") { sc.picture.value.box.sweeping != null }
            assertTrue("nothing kept for sending", b.outboxTexts().none { it.contains("logout") })
            sc.box.keepSweeping()
            sc.box.send()
            eventually("asked again") { sc.picture.value.box.sweeping != null }
            sc.box.send()
            eventually("yes: kept for when the computer is back") { b.outboxTexts().contains("/logout") }
            sc.box.type("/config")
            sc.box.send()
            eventually("not known here: goes as written") { b.outboxTexts().contains("/config") }
            sc.box.type("/review")
            sc.box.send()
            eventually("goes as written") { b.outboxTexts().contains("/review") }
        }
    }

    @Test fun `the last list read is kept on the device and judges a command typed offline after a restart`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            sc.box.type("/")
            eventually("the list read") { sc.picture.value.box.commands?.commands?.isNotEmpty() == true }
            assertTrue(KeptOutOfBackups.file("talk-commands-${b.key.value}.json"))
            b.g.refuse(); b.live.drop()
            b.restart(connected = false)
            eventually("kept server back, away") { b.app.connections.view(b.key)?.value?.live == false }
            val s2 = b.app.session(b.key, choirbook)
            s2.box.type("/config")
            s2.box.send()
            eventually("refused, from the kept list") { s2.picture.value.box.sendPress.let { it is nebrio.talk.Press.Failed && it.says == Words.commandAtTerminal("/config") } }
            s2.box.type("/review")
            s2.box.send()
            eventually("waits for its words") { s2.picture.value.box.sendPress.let { it is nebrio.talk.Press.Failed } }
            never("nothing kept for sending") { b.outboxTexts().any { it.startsWith("/config") || it.startsWith("/review") } }
            s2.box.type("/logout")
            s2.box.send()
            eventually("asked first") { s2.picture.value.box.sweeping != null }
        }
    }

    // ---- a new session

    @Test fun `the slash list while writing a new session's first message`() {
        Bed().use { b ->
            val sheet = b.app.talk.sheet
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", null, emptyList())
            eventually("open") { sheet.picture.value?.folder == "/home/priya/code/choirbook" }
            assertNull(sheet.picture.value!!.commands)
            sheet.type("/rev")
            eventually("the list") { sheet.picture.value!!.commands?.commands?.isNotEmpty() == true }
            val asked = b.requestsOf("commands.list").last()
            assertEquals("/home/priya/code/choirbook", asked.s("folder")); assertNull(asked.s("sessionId"))
            val first = sheet.picture.value!!.commands!!.commands.first()
            assertTrue(first.name.contains("review"))
            assertEquals("<pr number>", first.takes)
            sheet.useCommand(first.name)
            eventually("in the words") { sheet.picture.value!!.text.startsWith("/review ") }
            assertNull("a command with its words is no longer being chosen", sheet.picture.value!!.commands)
        }
    }

    @Test fun `a new project's name - the sheet says while it is typed why it won't do`() {
        Bed().use { b ->
            val sh = b.app.talk.sheet
            sh.begin(b.key, null, null, emptyList())
            eventually("open") { sh.picture.value != null }
            assertNull(sh.picture.value!!.projectNameProblem)
            sh.typeProjectName(".hidden")
            eventually("said") { sh.picture.value!!.projectNameProblem == Words.projectNameDot() }
            assertEquals(".hidden", sh.picture.value!!.projectName)
            sh.typeProjectName("a/b")
            eventually("said") { sh.picture.value!!.projectNameProblem == Words.projectNameSlash() }
            sh.typeProjectName("pantry")
            eventually("none") { sh.picture.value!!.projectName == "pantry" && sh.picture.value!!.projectNameProblem == null }
            assertEquals(Words.projectNameDot(), StartSheet.projectNameProblem(".x"))
        }
    }

    @Test fun `a model is found by a search once the list is long, in a session and for a new one`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            sc.changes.loadModels()
            eventually("short list") { sc.picture.value.changes.models?.models?.size == 3 }
            assertFalse("three need no search", sc.picture.value.changes.models!!.search)
            b.answer("models.list") { longModels(b) }
            val again = b.app.session(b.key, spokes)
            again.changes.loadModels()
            eventually("long list") { again.picture.value.changes.models?.models?.size == 14 }
            assertTrue(again.picture.value.changes.models!!.search)
            again.changes.searchModels("sonnet")
            eventually("found") { again.picture.value.changes.models!!.models.size == 5 }
            assertEquals("sonnet", again.picture.value.changes.models!!.query)
            assertEquals(Words.modelsFound(5, 14), again.picture.value.changes.models!!.matches)
            again.changes.searchModels("zzz")
            eventually("none") { again.picture.value.changes.models!!.models.isEmpty() }
            assertEquals(Words.noModelMatches("zzz"), again.picture.value.changes.models!!.matches)
            again.changes.searchModels("")
            eventually("all again") { again.picture.value.changes.models!!.models.size == 14 }
            // The new session's sheet, with a provider: its catalogue is searched on the computer too.
            val sheet = b.app.talk.sheet
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", null, emptyList())
            eventually("models") { sheet.picture.value?.models?.models?.size == 14 }
            sheet.pickProvider(ProviderId("prv-quill"))
            eventually("its models") { sheet.picture.value?.models?.models?.size == 14 }
            sheet.searchModels("haiku")
            eventually("found") { sheet.picture.value!!.models!!.models.size == 10 && sheet.picture.value!!.models!!.query == "haiku" }
            eventually("the catalogue asked") { b.requestsOf("models.list").any { it.s("query") == "haiku" && it.s("providerId") == "prv-quill" } }
        }
    }
}
