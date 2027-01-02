package nebrio.isolated

import nebrio.manage.testing.Bed
import nebrio.model.common.ProviderId
import nebrio.model.wire.*
import nebrio.talk.StartSheet
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The form of an isolated start. */
class StartFormTest : Base() {
    private val choirbook = "/home/priya/code/choirbook"
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val Bed.sh: StartSheet get() = app.talk.sheet
    private val Bed.f: IsolatedForm get() = sh.picture.value!!.isolated!!
    private fun Bed.open(folder: String = choirbook): StartSheet {
        until("connected") { app.connections.view(key)!!.value.live }
        app.talk.sheet.begin(key, folder, "Sort the photos", emptyList()); until("open") { sh.picture.value?.sealedOffer?.can == true }
        sh.sealed(true); until("the form") { sh.picture.value?.isolated != null }; return sh
    }
    private fun Bed.sent(): JsonObject { until("can start") { sh.picture.value!!.start.can }; val n = requestsOf("session.start").size; sh.start(); until("sent") { requestsOf("session.start").size == n + 1 }; return requestsOf("session.start").last().o("sealed") }
    private fun reach(f: IsolatedForm) = f.reach.single { it.chosen }.reach
    private val preset = """{"presetId":"ps-1","name":"Careful","what":{"network":"less","readFolders":["/home/priya/notes"],"onCopy":true,"less":{"network":"places","clean":"own_left_out","places":{"lists":["packages"],"names":["docs.python.org"]}},"minutes":60,"finish":{"kind":"after","minutes":5}},"agentsMay":false,"setBy":{"kind":"computer"},"at":1797208800000}"""
    private fun withPresets(vararg p: String): (JsonObject) -> Unit = { s -> s.o("isolatedChoices")["presets"] = jarr(*p.map { Json.parse(it) }.toTypedArray()) }

    @Test fun `T-12·11 nothing chosen starts as usual, and three choices are on top with the rest in one line`() {
        val b = bed(); b.open(); val f = b.f
        assertEquals(IsolatedReach.Internet, reach(f)); assertEquals(30, f.minutes.single { it.chosen }.minutes); assertEquals(null, f.unusual); assertEquals(10, f.finish.single { it.chosen }.minutes)
        assertEquals(listOf(IsolatedReach.Internet, IsolatedReach.Places, IsolatedReach.NoInternet), f.reach.map { it.reach }, "the home network is no line of these"); assertFalse(f.home.on)
        // The length is said there, so it goes along: without it the session would have no end by time.
        val sent = b.sent(); assertEquals(setOf("network", "readFolders", "minutes"), sent.members.keys.filterTo(HashSet()) { it != "writeFolders" }); assertEquals("30", sent.members["minutes"].toString().filter { it.isDigit() })
    }

    @Test fun `T-11·1 no internet, a clean start and a copy go in the words of the contract, and the line names what is unusual`() {
        val b = bed(); val sh = b.open()
        sh.isolatedReach(IsolatedReach.NoInternet); sh.isolatedCopy(true); sh.isolatedCleanStart(true, withoutProject = true); sh.isolatedMinutes(120); sh.isolatedFinish(null)
        assertEquals("On a copy, clean start without the project's instructions, stays open for more messages until its time is up", b.f.unusual)
        val s = b.sent()
        assertEquals("less", s.s("network")); assertEquals("maker_only", s.o("less").s("network")); assertEquals("project_left_out_too", s.o("less").s("clean"))
        assertEquals("true", s.members["onCopy"]!!.text()); assertEquals("120", s.members["minutes"]!!.text()); assertEquals("never", s.o("finish").s("kind"))
    }

    @Test fun `TS-58 what it can send is said with every reach, in the form and aloud`() {
        val b = bed(); val sh = b.open()
        val anywhere = "What the session can read, it can send anywhere."
        for ((r, says) in listOf(IsolatedReach.Internet to anywhere, IsolatedReach.HomeNetwork to anywhere, IsolatedReach.Places to "What the session can read, it can send to these places.",
            IsolatedReach.NoInternet to "The agent's maker gets to see what the session reads, since its model has to answer. Nobody else does.")) {
            sh.isolatedReach(r); assertEquals(says, b.f.sends); assertTrue(b.f.sends in b.f.spoken)
        }
        sh.isolatedReach(IsolatedReach.Places); assertNotNull(b.f.neighbours); assertTrue(b.f.lists.flatMap { it.warns }.any { "can't be kept apart" in it })
    }

    @Test fun `T-12·4 only chosen places needs one, sends lists and names, and takes no address or look-alike`() {
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.Places)
        assertEquals("Choose a list, or add a site.", b.f.namesWrong); assertFalse(sh.picture.value!!.start.can); sh.start(); never("nothing chosen") { b.requestsOf("session.start").isNotEmpty() }
        for (bad in listOf("https://docs.python.org/", "10.0.0.1", "docs", "d\u043ecs.python.org", "a b.org", "x.org:99999", "user@x.org", "0x7f.0x1")) assertNotNull(sh.isolatedPlace(bad), bad)
        assertEquals(emptyList<String>(), b.f.names)
        assertEquals(null, sh.isolatedPlace(" Docs.Python.org ")); sh.isolatedList("packages", true)
        val p = b.sent().o("less").o("places")
        assertEquals("""["packages"]""", p.a("lists").text()); assertEquals("""["docs.python.org"]""", p.a("names").text())
    }

    @Test fun `TS-61 a name that stands for other letters is shown as it is with its reading beside it`() {
        assertEquals("xn--bcher-kva.example (reads “bücher.example”)", IsolatedStart.shown("xn--bcher-kva.example"))
        assertEquals("docs.python.org", IsolatedStart.shown("docs.python.org")); assertTrue(IsolatedStart.shown("xn--!!.org").let { it.startsWith("xn--!!.org (") && it != "xn--!!.org" })
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.Places); sh.isolatedPlace("xn--bcher-kva.example"); assertTrue("bücher" in b.f.shownNames.single())
    }

    @Test fun `T-12·8 a preset fills the form and is named, and one changed afterwards goes without its name`() {
        val broken = preset.replace("ps-1", "ps-2").replace("\"at\":1797208800000", "\"at\":1797208800000,\"broken\":\"Its list is gone.\""); val elsewhere = preset.replace("ps-1", "ps-3").replace("\"name\":\"Careful\"", "\"name\":\"Careful\",\"forFolder\":\"/home/priya/code/ferry\"")
        val b = bed(edit = withPresets(preset, broken, elsewhere)); val sh = b.open()
        assertEquals(listOf("ps-1", "ps-2"), b.f.presets.map { it.presetId }); assertEquals("Its list is gone.", b.f.presets[1].offer.why); assertTrue(b.f.presets.none { it.chosen }, "none at first")
        sh.isolatedPreset("ps-2"); assertTrue(b.f.presets.none { it.chosen })
        sh.isolatedPreset("ps-1"); assertTrue(b.f.presets[0].chosen); assertTrue("“Packages”" in b.f.presets[0].says && "docs.python.org" in b.f.presets[0].says, b.f.presets[0].says)
        val s = b.sent(); assertEquals("ps-1", s.s("presetId")); assertEquals("places", s.o("less").s("network")); assertEquals("60", s.members["minutes"]!!.text()); assertEquals("""["/home/priya/notes"]""", s.a("readFolders").text())
        val c = bed(edit = withPresets(preset)); c.open(); c.sh.isolatedPreset("ps-1"); c.sh.isolatedMinutes(15); assertTrue(c.f.presets.none { it.chosen })
        assertEquals(null, c.sent().members["presetId"])
    }

    @Test fun `T-11·1 with another provider no internet can't be chosen, and chosen before it blocks the start instead of going wider`() {
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.NoInternet); sh.pickProvider(ProviderId("prv-quill"))
        b.until("blocked") { sh.picture.value!!.start.why?.startsWith("Without the internet") == true }
        assertFalse(b.f.reach.single { it.reach == IsolatedReach.NoInternet }.offer.can); sh.start()
        never("sent") { b.requestsOf("session.start").isNotEmpty() }
        assertEquals(IsolatedReach.NoInternet, reach(b.f)); sh.isolatedReach(IsolatedReach.Internet); assertTrue(sh.picture.value!!.start.can)
    }

    @Test fun `a copy takes no folder to change, and turned on lets go of those chosen`() {
        val b = bed(); val sh = b.open(); sh.addWriteFolder("/home/priya/else"); assertEquals(1, sh.picture.value!!.writeFolders.size)
        sh.isolatedCopy(true); assertEquals(0, sh.picture.value!!.writeFolders.size); sh.addWriteFolder("/home/priya/else"); assertEquals(0, sh.picture.value!!.writeFolders.size)
        assertFalse(sh.picture.value!!.writeOffer.can)
    }

    @Test fun `where a computer can't take more away, none of it is offered, and the start says only what it can`() {
        val b = bed("sealed_less", "isolated_choices", "isolated_browser"); val sh = b.open(); val f = b.f
        assertEquals(listOf(IsolatedReach.Internet), f.reach.map { it.reach }); assertTrue(f.minutes.isEmpty() && f.finish.isEmpty() && f.presets.isEmpty())
        assertTrue(listOf(f.cleanStart, f.withoutProject, f.browser).all { it.offer == nebrio.talk.Offer(false, null) })
        sh.isolatedReach(IsolatedReach.NoInternet); sh.isolatedReach(IsolatedReach.Places); sh.isolatedMinutes(5); sh.isolatedCleanStart(true); sh.isolatedBrowser(true)
        assertEquals(setOf("network", "readFolders"), b.sent().members.keys.filterTo(HashSet()) { it != "writeFolders" })
    }

    @Test fun `kept while the app is ended it comes back as it was, and damaged it comes back with no internet`() {
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.Places); sh.isolatedPlace("docs.python.org"); sh.isolatedCopy(true); sh.isolatedMinutes(15)
        val kept = sh.savedPart()!!; val was = b.f; sh.close(); sh.restore(kept); assertEquals(was, b.f)
        val hurt = Json.parse(Json.write(kept).replace("\"places\"", "\"one_newer\"")); sh.close(); sh.restore(hurt)
        assertEquals(IsolatedReach.NoInternet, reach(b.f)); assertTrue(sh.picture.value!!.sealed)
    }

    @Test fun `the project's own presets come first, and no preset again is the plain form`() {
        val own = preset.replace("ps-1", "ps-3").replace("\"name\":\"Careful\"", "\"name\":\"Own\",\"forFolder\":\"$choirbook\"")
        val b = bed(edit = withPresets(preset, own)); val sh = b.open(); assertEquals(listOf("ps-3", "ps-1"), b.f.presets.map { it.presetId })
        val plain = b.f; sh.isolatedPreset("ps-3"); assertTrue(b.f.presets[0].chosen); sh.isolatedNoPreset(); assertEquals(plain, b.f)
        sh.isolatedMinutes(60); sh.isolatedNoPreset(); assertEquals(60, b.f.minutes.single { it.chosen }.minutes, "what was chosen by hand stays")
    }

    @Test fun `a browser and the home network go only together with the internet, and less reach lets go of them`() {
        val b = bed(); val sh = b.open(); sh.isolatedBrowser(true); sh.isolatedReach(IsolatedReach.HomeNetwork); assertTrue(b.f.browser.on && b.f.home.on && IsolatedReach.Internet == reach(b.f)); assertTrue("home network" in b.f.unusual!!)
        for (r in listOf(IsolatedReach.NoInternet, IsolatedReach.Places)) {
            sh.isolatedReach(IsolatedReach.Internet); sh.isolatedBrowser(true); assertTrue(b.f.browser.on); sh.isolatedReach(r)
            assertFalse(b.f.browser.on || b.f.home.on); assertEquals("Needs the internet.", b.f.browser.offer.why); sh.isolatedBrowser(true); sh.isolatedReach(IsolatedReach.HomeNetwork); assertFalse(b.f.browser.on || b.f.home.on); assertEquals(r, reach(b.f))
        }
        sh.isolatedReach(IsolatedReach.NoInternet); assertFalse(b.sent().members.containsKey("browser"))
    }

    @Test fun `TS-51 the choices are one start's, and nothing here changes one that runs`() {
        val b = bed(); val sh = b.open(); b.until("one runs") { b.app.connections.view(b.key)!!.value.picture!!.sessions.isNotEmpty() }; sh.isolatedReach(IsolatedReach.NoInternet); b.sent()
        val types = b.s.requests.map { it.s("type") }.toSet(); assertTrue(types.none { it!!.startsWith("sealed.") && it != "sealed.status" || it == "settings.change" || it == "session.restart" }, types.toString())
    }

    @Test fun `VS-13 a folder that may not be given is refused in the server's words, and the field is marked`() {
        val b = bed(); val sh = b.open(); sh.addWriteFolder("/home/priya/.ssh"); b.refuse("session.start") { b.fx("session.start.answer~cannot-copy").o("refused").also { it["cause"] = jstr("forbidden"); it["says"] = jstr("That folder holds keys and is never given."); it["field"] = jstr("sealed.writeFolders") } }
        b.until("can") { sh.picture.value!!.start.can }; sh.start(); b.until("said") { sh.picture.value!!.failed?.contains("holds keys") == true }; assertEquals(FormField.WriteFolders, sh.picture.value!!.wrongAt); assertTrue(sh.picture.value!!.sealed)
    }

    @Test fun `a list is as long as the server takes, and one more place is said not to fit`() {
        val names = (1..IsolatedLimits.NAMES_IN_A_START).map { "p$it.example.org" }; val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.Places); for (n in names) assertEquals(null, sh.isolatedPlace(n))
        assertNotNull(sh.isolatedPlace("more.example.org")); assertEquals(null, sh.isolatedPlace(names[0]), "there already"); assertEquals(names, b.f.names); assertEquals(names, b.sent().o("less").o("places").a("names").items.map { it.text().trim('"') })
    }

    @Test fun `TS-105 the agent's question about the folder comes before the yeses, whose order is the server's`() {
        val b = bed(); val sh = b.open()
        b.refuse("session.start") { r -> val yes = (r.members["confirmed"] as? JsonArray)?.items.orEmpty().map { it.text().trim('"') }
            if (r.members["trust"] == null) b.refused("session.start.answer~isolated-needs-trust") else if ("cf-less-8" !in yes) b.refused("session.start.answer~sign-in-inside") else if ("cf-places-5" !in yes) b.refused("session.start.answer~places-need-confirmation") else null }
        b.until("can") { sh.picture.value!!.start.can }; sh.start(); b.until("trust") { sh.picture.value!!.trust != null }; assertEquals(null, sh.picture.value!!.confirmation); sh.trust(true)
        b.until("the start's yes") { sh.picture.value!!.confirmation?.says?.contains("no internet") == true }; assertTrue("own sign-in" in sh.picture.value!!.confirmation!!.warning!!); sh.confirm()
        b.until("the places' yes") { sh.picture.value!!.confirmation?.says?.contains("docs.python.org") == true }; sh.confirm(); b.until("sent whole") { b.requestsOf("session.start").size == 4 }
        val r = b.requestsOf("session.start").last(); assertNotNull(r.members["trust"]); assertEquals(listOf("cf-less-8", "cf-places-5"), r.a("confirmed").items.map { it.text().trim('"') })
    }

    @Test fun `one start's choices are never the next one's`() {
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.NoInternet); sh.isolatedMinutes(240); sh.sealed(false); sh.sealed(true)
        assertEquals(IsolatedReach.Internet, reach(b.f)); sh.isolatedReach(IsolatedReach.NoInternet); sh.close(); b.open()
        assertEquals(IsolatedReach.Internet, reach(b.f)); assertEquals(30, b.f.minutes.single { it.chosen }.minutes)
    }

    @Test fun `T-11·4 the same form sets a start for later, and a schedule opened again shows its choices`() {
        val b = bed(); val sh = b.open(); sh.isolatedReach(IsolatedReach.NoInternet); sh.isolatedMinutes(60)
        b.answer("schedule.put") { b.ok("schedule.put.answer") }
        b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }
        val f = b.app.scheduleForm.value!!; f.kind(nebrio.later.Occasion.Daily); f.time("09:00"); b.until("can save") { f.picture.value.save.can }; f.save(); b.until("set") { b.requestsOf("schedule.put").size == 1 }
        val s = b.requestsOf("schedule.put").single().o("what").o("sealed"); assertEquals("less", s.s("network")); assertEquals("maker_only", s.o("less").s("network")); assertEquals("60", s.members["minutes"]!!.text())
    }

}
