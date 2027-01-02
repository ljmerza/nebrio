package nebrio.talk

import nebrio.platform.*
import nebrio.platform.VirtualClock
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import nebrio.testing.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import nebrio.testing.copyDeep
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class StartTest : TalkBase() {
    private fun T.open(words: String = "fix the importer"): StartSheet {
        val sh = talk.sheet
        talk.newSessions.begin(key, "/home/priya/code/choirbook", words, emptyList())
        try { eventually("sheet", 8) { sh.picture.value?.start?.can == true } } catch (e: AssertionError) { throw AssertionError("agent=" + sh.picture.value?.agent + " start=" + sh.picture.value?.start + " agents=" + setup.view.picture?.agents) }
        return sh
    }

    private fun agent(snap: JsonObject, which: String): JsonObject = snap.a("agents").items.map { it as JsonObject }.first { it.s("agent") == which }

    @Test fun `starting sends the sheet as chosen and goes to the new session`() {
        val t = T()
        val sh = t.open()
        // A picture of the sheet is on its way (here a press made on another thread) while the start is
        // answered. It is held, already past "is the sheet open?", until the sheet has closed, or waits to close. This
        // is the order in which the test failed now and then: the sheet came back over the session it had started.
        val presser = AtomicReference<Thread>()
        val closer = AtomicReference<Thread>()
        val heldThere = CountDownLatch(1); val go = CountDownLatch(1); val drawn = CountDownLatch(1)
        sh.drawing = { draw ->
            if (Thread.currentThread() === presser.get()) { heldThere.countDown(); go.await(20, TimeUnit.SECONDS); draw(); drawn.countDown() } else draw()
        }
        sh.closing = { closer.set(Thread.currentThread()) }
        val answer = t.s.holdBack { it.s("type") == "session.start" }
        sh.start()
        t.eventually("asked") { answer.count == 1 }
        val press = Thread { sh.pickEffort("high") }
        presser.set(press); press.start()
        assertTrue("the press's picture is held", heldThere.await(20, TimeUnit.SECONDS))
        answer.let()
        t.eventually("closed, or waiting to close") { t.where.opened.any { it is LastScreen.Screen.Session } || closer.get()?.state == Thread.State.BLOCKED }
        go.countDown()
        assertTrue("drawn", drawn.await(20, TimeUnit.SECONDS)); press.join(20_000)
        t.eventually("started") { t.where.opened.any { it is LastScreen.Screen.Session } }
        val r = t.got("session.start").single()
        assertEquals("/home/priya/code/choirbook", r.s("folder"))
        assertEquals("ask", r.s("caution"))
        assertEquals("fix the importer", r.o("firstMessage").s("text"))
        assertNull(sh.picture.value)
    }

    @Test fun `V-31 VS-12 no to trusting a new folder - nothing starts, words and folder stay`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "session.start" && r.members["trust"] == null) FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-trust").o("refused")) else FakeServer.Policy.Answer }
        val sh = t.open()
        sh.start()
        t.eventually("trust asked") { sh.picture.value?.trust != null }
        assertTrue(sh.picture.value!!.trust!!.words.startsWith("Do you trust the files in this folder?"))
        sh.trust(false)
        never("sent again") { t.got("session.start").size > 1 }
        val p = sh.picture.value!!
        assertEquals("fix the importer", p.text)
        assertEquals("/home/priya/code/choirbook", p.folder)
        assertTrue(t.where.opened.isEmpty())
        // The one begun stands on the list with this question: the no ends it, and nothing else does.
        val begun = Fixtures.obj("session.start.answer~needs-trust").o("refused").o("trust").s("sessionId")!!
        t.eventually("ended") { t.got("session.end").map { it.s("sessionId") } == listOf(begun) }
        // Yes sends the digest of those very words.
        sh.start(); t.eventually("asked again") { sh.picture.value?.trust != null }
        sh.trust(true)
        t.eventually("sent with trust") { t.got("session.start").any { (it.members["trust"] as? JsonObject)?.s("digest") == "d7bcb7a1a7fc84cb1faab767ef57bfe19b4493f1881b57da60bdff0c30edd719" } }
    }

    @Test fun `NEEDS-3 22-1 trust left unanswered waits on the session's own page, and with a server of 1_0_0, that has none, it is a no`() {
        for (older in listOf(false, true)) {
            val t = T()
            t.s.policy = { r -> if (r.s("type") == "session.start") FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-trust").o("refused").also { if (older) it.o("trust").members.remove("sessionId") }) else FakeServer.Policy.Answer }
            val sh = t.open(); sh.start(); t.eventually("asked") { sh.picture.value?.trust != null }
            sh.trustLater()
            if (older) { t.eventually("the sheet stays") { sh.picture.value?.trust == null && sh.picture.value?.text == "fix the importer" }; assertTrue(t.where.opened.isEmpty()) }
            else { t.eventually("its page") { t.where.opened.isNotEmpty() }; assertNull(sh.picture.value) }
            never("ended") { t.got("session.end").isNotEmpty() }
        }
    }

    @Test fun `AS-19 VS-8 the sheet opens on a caution that asks, never on one that doesn't, and none is remembered`() {
        val t = T(edit = { snap -> agent(snap, "claude_code")["usualCaution"] = jstr("skip_asking") })
        val sh = t.open()
        assertEquals(Caution.Ask, sh.picture.value!!.caution)
        sh.pickCaution(Caution.SkipAsking)
        assertNotNull(sh.picture.value!!.cautionWarning)
        sh.start()
        t.eventually("started") { t.where.opened.isNotEmpty() }
        val remembered = t.talk.store.choices(t.key)!!
        assertEquals("/home/priya/code/choirbook", remembered.folder)
        // The next sheet opens on asking again.
        t.talk.newSessions.begin(t.key, null, null, emptyList())
        t.eventually("open again") { t.talk.sheet.picture.value != null }
        assertEquals(Caution.Ask, t.talk.sheet.picture.value!!.caution)
        assertEquals("/home/priya/code/choirbook", t.talk.sheet.picture.value!!.folder)
    }

    @Test fun `AS-19 a usual caution that asks is used`() {
        val t = T(edit = { snap -> agent(snap, "claude_code")["usualCaution"] = jstr("plan_first") })
        val sh = t.open()
        assertEquals(Caution.PlanFirst, sh.picture.value!!.caution)
    }

    @Test fun `A-37 only Codex is installed - no choice of agent`() {
        val t = T(edit = { snap -> snap.a("agents").items.removeIf { (it as JsonObject).s("agent") == "claude_code" }; agent(snap, "codex")["readiness"] = jobj("ready" to jbool(true)) })
        val sh = t.open()
        assertTrue(sh.picture.value!!.agents.isEmpty())
        assertEquals(AgentKind.Codex, sh.picture.value!!.agent)
    }

    @Test fun `A-38 Codex signed out - there, greyed, with the reason and the command`() {
        val t = T(edit = { snap -> agent(snap, "codex")["readiness"] = jobj("ready" to jbool(false), "why" to jstr("signed_out"), "says" to jstr("Codex is signed out on this computer."), "command" to jstr("codex login")) })
        val sh = t.open()
        val codex = sh.picture.value!!.agents.single { it.agent == AgentKind.Codex }
        assertFalse(codex.offer.can)
        assertEquals("Codex is signed out on this computer.", codex.offer.why)
        assertEquals("codex login", codex.command)
        sh.pickAgent(AgentKind.Codex)
        assertEquals(AgentKind.ClaudeCode, sh.picture.value!!.agent)
    }

    @Test fun `a demand for a yes - shown in the server's words, yes sends again with its id`() {
        val t = T(world = World(clock = VirtualClock(1_797_238_800_000L)))
        t.s.policy = { r -> if (r.s("type") == "session.start" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-confirmation").o("refused")) else FakeServer.Policy.Answer }
        val sh = t.open()
        sh.start()
        t.eventually("asked") { sh.picture.value?.confirmation != null }
        assertTrue(sh.picture.value!!.confirmation!!.says.startsWith("The session runs in a container"))
        sh.decline()
        never("sent on no") { t.got("session.start").size > 1 }
        sh.start(); t.eventually("asked again") { sh.picture.value?.confirmation != null }
        sh.confirm()
        t.eventually("started") { t.where.opened.isNotEmpty() }
        // The server takes the yes only for a request with exactly the same fields: the first message is the same one, its id too.
        val sent = t.got("session.start")
        assertEquals(3, sent.size)
        assertEquals(1, sent.map { r -> r.members.filterKeys { it != "requestId" && it != "confirmed" }.toString() }.distinct().size)
        assertTrue(sent.last().o("firstMessage").s("messageId")!!.isNotEmpty())
    }

    @Test fun `a failed start keeps the words and is said even when the sheet was closed`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "session.start") FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~folder-gone").o("refused")) else FakeServer.Policy.Answer }
        val sh = t.open()
        sh.start()
        t.eventually("failed") { sh.picture.value?.failed != null }
        assertEquals("fix the importer", sh.picture.value!!.text)
        // Closed before the answer is there, every time: an answer that came first was shown in the sheet, and isn't said again.
        val held = t.s.holdBack { it.s("type") == "session.start" }
        sh.start(); sh.close(); held.let()
        t.eventually("said") { t.notes.said.any { it.startsWith("It didn't start. Your task is kept in “New session”.") } }
    }

    @Test fun `VS-13 VS-14 sealed - offered where the machine can, home network asked apart, files refused`() {
        val t = T(edit = nebrio.testing.everything())
        val sh = t.open()
        assertTrue(sh.picture.value!!.sealedOffer.can)
        sh.sealed(true)
        assertTrue(sh.picture.value!!.homeNetwork.can)
        assertFalse(sh.picture.value!!.homeNetworkOn)
        repeat(9) { sh.addReadFolder("/home/priya/ro$it") }
        assertEquals(8, sh.picture.value!!.readFolders.size)
        sh.attach(LocalFileRef("x", "x.png", "image/png", LocalFileRef.Kind.Screenshot))
        assertEquals(Words.sealedNoFiles(), sh.picture.value!!.start.why)
        sh.removeFile(0)
        sh.start()
        t.eventually("sent") { t.got("session.start").size == 1 }
        assertEquals("internet_only", t.got("session.start").single().o("sealed").s("network"))
        // Where it can't, it says why.
        val t2 = T(edit = { snap -> nebrio.testing.everything()(snap); snap.o("server")["can"] = jobj("signInOnScreen" to jbool(false), "sealed" to jobj("possible" to jbool(false), "why" to jstr("not_linux"))) })
        val sh2 = t2.open()
        assertEquals(Words.sealedImpossible(nebrio.model.connection.MachineCan.Sealed.Impossible.Why.NotLinux), sh2.picture.value!!.sealedOffer.why)
    }

    @Test fun `CS-62 a server that isn't connected can't be started on, and gets nothing`() {
        val t = T()
        val sh = t.open()
        t.disconnect()
        t.eventually("no longer on offer") { sh.picture.value?.start?.can == false }
        sh.start()
        never("sent") { t.got("session.start").isNotEmpty() }
        assertFalse(sh.picture.value!!.servers.single().offer.can)
    }

    @Test fun `folders - suggested, a new project made with a plain name only`() {
        val t = T()
        val sh = t.open()
        t.eventually("suggested") { sh.picture.value!!.folders.isNotEmpty() }
        for (bad in listOf("", ".hidden", "a/b", "x".repeat(101), "bell\u0007")) {
            sh.createProject(bad)
            assertTrue(bad, sh.picture.value!!.folderPress is Press.Failed)
        }
        assertTrue(t.got("folders.create_project").isEmpty())
        sh.createProject("tidy-tests")
        t.eventually("made") { t.got("folders.create_project").size == 1 && sh.picture.value!!.folderPress == Press.Idle }
    }

    @Test fun `models - the default names its model, a provider choice for Claude Code`() {
        val t = T()
        val sh = t.open()
        t.eventually("models") { sh.picture.value!!.models != null }
        assertTrue(sh.picture.value!!.models!!.defaultMeans!!.contains("Opus 5.5"))
        assertTrue(sh.picture.value!!.providers.isNotEmpty())
        sh.pickProvider(ProviderId("pv-basalt"))
        t.eventually("asked for that provider") { t.got("models.list").any { it.s("providerId") == "pv-basalt" } }
    }

    // ---- what was written and not sent

    private fun T.plain(folder: String? = null): SheetPicture { talk.newSessions.begin(key, folder, null, emptyList()); eventually("open") { talk.sheet.picture.value?.start != null }; return talk.sheet.picture.value!! }

    @Test fun `words written for a new session and not sent stand there again, with their files, for the folder they were meant for`() {
        val t = T(); val sh = t.open("print the alto part"); val alto = LocalFileRef("sc-3", "alto.pdf", "application/pdf", LocalFileRef.Kind.File); t.w.localFiles.put("sc-3", ByteArray(900) { it.toByte() }); sh.attach(alto); t.eventually("attached") { sh.picture.value!!.files == listOf(alto.name) }
        sh.close(); assertNull(sh.picture.value)
        t.plain("/srv/spokes").let { p -> assertEquals("/srv/spokes" to "", p.folder to p.text); assertTrue(p.files.isEmpty()) }
        sh.type("true the wheel"); sh.close()
        // For a folder by name what was meant for it; with none named, what was written last.
        t.plain("/home/priya/code/choirbook").let { p -> assertEquals("print the alto part", p.text); assertEquals(listOf(alto.name), p.files) }
        sh.close(); sh.close()
        t.plain("/srv/spokes").let { p -> assertEquals("true the wheel", p.text) }; sh.type(""); sh.close()
        t.plain().let { p -> assertEquals("print the alto part" to "/home/priya/code/choirbook", p.text to p.folder) }
        // Sent, it is gone; and something shared meanwhile takes none of it.
        t.eventually("can start") { sh.picture.value!!.start.can }
        sh.start(); t.eventually("started") { t.got("session.start").size == 1 && sh.picture.value == null }
        assertEquals("its file with it", 1, t.got("session.start").single().o("firstMessage").a("attachments").items.size)
        assertEquals("", t.plain().text)
    }

    @Test fun `a sheet opened with words of its own leaves what waited, and both are there afterwards`() {
        val t = T(); val sh = t.open("print the alto part"); sh.close()
        assertEquals("look at this", t.open("look at this").picture.value!!.text)
        sh.close()
        assertEquals("print the alto part\nlook at this", t.plain("/home/priya/code/choirbook").text)
    }

    @Test fun `closed while its start is on its way - opened again it is that start, and once refused the words wait in the sheet as the note says`() {
        val t = T(); val sh = t.open("print the alto part")
        t.s.policy = { r -> if (r.s("type") == "session.start") FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~folder-gone").o("refused")) else FakeServer.Policy.Answer }
        val held = t.s.holdBack { it.s("type") == "session.start" }
        sh.start(); t.eventually("asked") { held.count == 1 }; sh.close()
        t.plain().let { p -> assertEquals("print the alto part", p.text); assertEquals("not a second start beside it", Press.OnItsWay, p.press); assertFalse(p.start.can) }
        sh.close(); held.let()
        t.eventually("said") { t.notes.said.any { "is kept in “New session”" in it } }
        t.plain().let { p -> assertEquals("print the alto part", p.text); assertTrue(p.start.can) }
        assertEquals(1, t.got("session.start").size)
    }

    @Test fun `a sheet begun for a provider is on its server with it chosen, whatever draws the sheet in between`() {
        val t = T()
        val sheet = t.talk.sheet
        // Something else draws the sheet (here a press on it, from another thread) after it was marked open and before its server was chosen. That
        // moment is made, and what was drawn is kept: a sheet drawn there is already on its server, or isn't drawn.
        var between: SheetPicture? = null
        sheet.beginning = {
            sheet.beginning = null
            Thread { sheet.keepSweeping() }.apply { start(); join(20_000) }
            between = sheet.picture.value
        }
        t.talk.newSessions.begin(t.key, null, null, emptyList(), AgentKind.ClaudeCode, ProviderId("pv-or"))
        t.eventually("open") { sheet.picture.value != null }
        assertEquals(t.key, between?.server ?: t.key)
        assertEquals(t.key, sheet.picture.value!!.server)
        t.eventually("provider chosen") { sheet.picture.value!!.providers.any { it.chosen && it.id == ProviderId("pv-or") } }
    }

    @Test fun `the models of a provider left a moment ago don't land on the one chosen now`() {
        val t = T()
        t.s.answerOk = { r ->
            if (r.s("type") == "models.list") (Fixtures.obj("models.list.answer").o("ok").copyDeep() as JsonObject).also { it.o("usual")["label"] = jstr("for " + (r.s("providerId") ?: "subscription")) }
            else t.s.defaultOk(r)
        }
        val sh = t.open()
        t.eventually("models") { sh.picture.value!!.models != null }
        // The list for the provider chosen first is held until the person has chosen another.
        val held = t.s.holdBack { it.s("type") == "models.list" && it.s("providerId") == "pv-basalt" }
        sh.pickProvider(ProviderId("pv-basalt"))
        t.eventually("asked") { held.count == 1 }
        sh.pickProvider(null)
        t.eventually("the newer list") { sh.picture.value!!.models?.defaultMeans?.contains("for subscription") == true }
        held.let()
        never("the older list shown") { sh.picture.value!!.models?.defaultMeans?.contains("for subscription") != true }
    }
}
