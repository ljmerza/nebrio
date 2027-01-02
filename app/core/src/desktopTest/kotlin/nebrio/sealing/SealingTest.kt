package nebrio.sealing

import nebrio.changes.*
import nebrio.later.*
import nebrio.manage.testing.Bed
import nebrio.model.common.*
import nebrio.model.schedules.*
import nebrio.model.wire.*
import nebrio.model.sealed.SealedImage
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test
import java.time.*

/** What isolated sessions need on a server, the folders one may change, and what the look at its end found. */
class SealingTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun arr(vararg v: JsonValue) = JsonArray(arrayListOf(*v))

    @Test fun `turning one on asks with the server's words, off never, and what isn't told isn't off`() {
        val b = bed(edit = { it.o("settings")["sealed"] = jbool(false); it.o("settings").members.remove("sealedCommand") })
        val s = b.m.sealed(b.key).closing(); b.until("drawn") { s.picture.value.switches.size == 3 }
        fun line(w: SealedSwitchLine.Which) = s.picture.value.switches.first { it.which == w }
        assertNull(line(SealedSwitchLine.Which.Command).on); assertFalse(line(SealedSwitchLine.Which.Command).offer.can)
        assertTrue(line(SealedSwitchLine.Which.HomeNetwork).offer.can, "off is always possible")
        b.refuse("settings.change") { r -> if ((r.members["on"] as JsonBool).value && (r.members["confirmed"] as? JsonArray)?.items.orEmpty().isEmpty()) b.refused("settings.change.answer~sealed-on") else null }
        s.switch(SealedSwitchLine.Which.Sealed, true); b.until("asked") { s.picture.value.question?.says?.contains("nothing asks before a tool") == true }
        assertEquals(false, line(SealedSwitchLine.Which.Sealed).on)
        s.yes(); b.until("sent") { b.requestsOf("settings.change").size == 2 }
        assertEquals("""["cf-sealed-on"]""", Json.write(b.requestsOf("settings.change")[1].members["confirmed"]!!))
        s.switch(SealedSwitchLine.Which.HomeNetwork, false); b.until("off") { b.requestsOf("settings.change").size == 3 }
        assertNull(s.picture.value.question)
    }

    @Test fun `the image being made shows its step and can't be made twice, and the sign-in is the agent's own`() {
        val b = bed(); val s = b.m.sealed(b.key).closing(); fun tools() = s.picture.value.images.first { it.image == SealedImage.WithTools }
        b.until("ready") { s.picture.value.canStart && tools().build.can }
        s.build(SealedImage.WithTools); b.until("asked for") { b.requestsOf("sealed.image.build").size == 1 }
        b.live.event(b.fx("sealed_status_changed")); b.until("building") { tools().need.progress != null }
        assertTrue(tools().need.state.startsWith("Building. Step "), tools().need.state); assertFalse(tools().build.can)
        s.build(SealedImage.WithTools); never("twice") { b.requestsOf("sealed.image.build").size > 1 }
        assertTrue(s.picture.value.needs.any { it.title == WordsSealing.signInTitle })
    }

    @Test fun `TS-18 making ready for isolated sessions asks for nothing that moves a sign-in or changes an account`() {
        val b = bed(); val s = b.m.sealed(b.key).closing(); b.until("ready") { s.picture.value.canStart && s.picture.value.images.any { it.build.can } }
        val signIn = s.picture.value.needs.single { it.title == WordsSealing.signInTitle }; assertTrue(signIn.state.isNotBlank())
        for (i in s.picture.value.images) s.build(i.image); b.until("asked for") { b.requestsOf("sealed.image.build").isNotEmpty() }
        never("an account touched") { b.s.requests.any { it.s("type")!!.startsWith("accounts.") } }
    }

    @Test fun `a server in a container has none and says why, with no container program to install and nothing to make or sign in to`() {
        val b = bed(edit = { it.o("server").o("can")["sealed"] = Fixtures.obj("server_changed~in-a-container").o("server").o("can").o("sealed"); for (k in listOf("sealed", "sealedHomeNetwork", "sealedCommand")) it.o("settings")[k] = jbool(false) })
        val s = b.m.sealed(b.key).closing(); val why = "Install Nebrio on the computer itself to have isolated sessions. Here it runs in a container, and they would need one beside it."
        b.until("said") { s.picture.value.ready == why }
        val p = s.picture.value; assertTrue(p.needs.isEmpty() && p.images.isEmpty() && p.statusTitle == null, "$p"); assertFalse(p.signIn.can || p.lookOnceMore.can || p.canStart)
        assertEquals(List(3) { false to why }, p.switches.map { it.offer.can to it.offer.why }); assertFalse("ocker" in p.toString() || "odman" in p.toString(), p.toString())
        val sh = b.app.talk.sheet; sh.begin(b.key, "/home/priya/code/choirbook", null, emptyList()); b.until("the form says why too") { sh.picture.value?.sealedOffer?.why == why }; assertFalse(sh.picture.value!!.sealedOffer.can)
    }

    @Test fun `what a server doesn't tell of has no line and says so`() {
        val b = Bed().closing(); val s = b.m.sealed(b.key).closing(); b.until("drawn") { s.picture.value.switches.isNotEmpty() }
        assertTrue(s.picture.value.switches.all { it.on == null && !it.offer.can && it.note == WordsSealing.settingUnknown }); assertNull(s.picture.value.statusTitle)
    }

    @Test fun `TS-113 each image is made by its own name, one at a time`() {
        val b = bed(); b.answer("sealed.image.build") { b.ok("sealed.image.build.answer") }; val s = b.app.sealed(b.key).closing(); val p = { s.picture.value.images }; b.until("two") { p().size == 2 && p().all { it.build.can } }
        assertEquals(listOf(SealedImage.WithTools, SealedImage.Small), p().map { it.image }); assertTrue("gcc" in p()[0].says && " on the disk" in p()[1].says); assertEquals(WordsSealing.buildAgain, p()[0].buildLabel); assertFalse(s.picture.value.needs.any { p().any { i -> i.need.title == it.title } })
        s.build(SealedImage.Small); b.until("asked for") { b.requestsOf("sealed.image.build").size == 1 }; assertEquals("small", b.requestsOf("sealed.image.build").single().s("image"))
        b.live.event("sealed_status_changed~one-image-building"); b.until("its step") { p()[1].need.progress != null }; assertTrue("2 of 5" in p()[1].need.state, p()[1].need.state); assertNull(p()[0].need.progress); assertEquals(WordsSealing.buildOther, p()[0].build.why)
        s.build(SealedImage.WithTools); s.build(SealedImage.Small); s.build(SealedImage.Unknown); never("two at once") { b.requestsOf("sealed.image.build").size > 1 }
        b.live.event("sealed_status_changed~unknown-image"); b.until("only those it knows") { p().none { it.image == SealedImage.Unknown } }
    }

    @Test fun `a sign-in the server can't tell of is not known, neither there nor missing, and commands are said to run several at a time`() {
        val b = bed(); b.live.event(b.fx("sealed_status_changed~two-images") { it.o("status").o("signIn")["state"] = jstr("not_known") }); val s = b.app.sealed(b.key).closing()
        b.until("not known") { s.picture.value.needs.any { it.state.startsWith("Not checked yet") } }
        b.until("switches") { s.picture.value.switches.any { it.which == SealedSwitchLine.Which.Command } }; assertEquals(WordsSealing.commandSays, s.picture.value.switches.first { it.which == SealedSwitchLine.Which.Command }.says)
    }

    @Test fun `NS-19 each write folder has its own yes, four at most`() {
        val b2 = bed(); val s2 = b2.app.talk.sheet
        b2.app.talk.newSessions.begin(b2.key, "/home/priya/code/choirbook", null, emptyList())
        b2.until("open") { s2.picture.value?.sealedOffer?.can == true }; s2.sealed(true); s2.addReadFolder("/a")
        for (f in listOf("/a", "/b", "/c", "/d", "/e", "/a")) s2.addWriteFolder(f)
        assertEquals(listOf("/a", "/b", "/c", "/d"), s2.picture.value!!.writeFolders); assertEquals(emptyList<String>(), s2.picture.value!!.readFolders)
        s2.removeWriteFolder("/c"); s2.removeWriteFolder("/d")
        b2.refuse("session.start") { r ->
            val n = (r.members["confirmed"] as? JsonArray)?.items.orEmpty().size
            if (n < 3) b2.refused("schedule.put.answer~needs-confirmation").also { it.o("confirmation")["id"] = jstr("cf-$n"); it.o("confirmation")["kind"] = jstr("sealed_write_folder"); it.o("confirmation")["command"] = jstr("/folder$n") } else null
        }
        b2.until("can") { s2.picture.value!!.start.can }; s2.start()
        for (n in 0..2) { b2.until("yes $n") { s2.picture.value?.confirmation?.command == "/folder$n" }; s2.confirm() }
        b2.until("sent whole") { b2.requestsOf("session.start").size == 4 }
        val r = b2.requestsOf("session.start").last()
        assertEquals("""["/a","/b"]""", Json.write(r.o("sealed").members["writeFolders"]!!)); assertEquals(3, r.a("confirmed").items.size)
    }

    @Test fun `NS-20 a look that couldn't finish, isn't known or contradicts itself is never nothing found`() {
        val b = bed()
        fun look(l: JsonObject?): LookPicture {
            val e = b.fx("session_changed~sealed-clean"); val id = "look-" + (l?.s("kind") ?: "none") + "-" + (l?.members?.size ?: 0)
            e.o("session")["id"] = jstr(id); if (l == null) e.o("session").o("sealed").members.remove("look") else e.o("session").o("sealed")["look"] = l
            b.live.event(e)
            b.until("on the list") { b.app.connections.view(b.key)!!.value.picture!!.sessions.containsKey(SessionId(id)) }
            val s = b.app.session(b.key, SessionId(id)); b.until("look") { s.picture.value.look != null }
            return s.picture.value.look!!
        }
        val now = jnum(b.w.clock.now())
        val find = arr(jobj("kind" to jstr("runs_by_itself"), "path" to jstr(".husky/\u202Epre"), "says" to jstr("A git hook manager's hook.")))
        val clean = look(jobj("kind" to jstr("nothing_found"), "at" to now)); assertEquals(LookPicture.State.Clean, clean.state)
        val others = listOf(look(null), look(jobj("kind" to jstr("looking"), "since" to now)), look(jobj("kind" to jstr("incomplete"), "why" to jstr("time"), "at" to now, "findings" to arr())),
            look(jobj("kind" to jstr("hologram"))), look(jobj("kind" to jstr("found"), "at" to now, "findings" to arr())))
        assertEquals(listOf(LookPicture.State.NotLooked, LookPicture.State.Looking, LookPicture.State.Unfinished, LookPicture.State.NotShown, LookPicture.State.NotShown), others.map { it.state })
        assertTrue(others.none { it.says == clean.says })
        val inc = look(jobj("kind" to jstr("incomplete"), "why" to jstr("too_many_files"), "at" to now, "findings" to find, "x" to jbool(true)))
        assertEquals(1, inc.findings.size); assertTrue(inc.says.contains("there may be more")); assertTrue("\u202E" !in inc.findings[0].path)
    }
}
