package nebrio.isolated

import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.sealed.IsolatedNote
import nebrio.model.sealed.IsolatedWorkflows
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** One server's settings about isolated sessions: how many, what agents know, presets, lists of places, copies. */
class SettingsTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}): Bed = Bed(edit = { everything(*without)(it); edit(it) }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live } }
    private fun Bed.settings(): IsolatedSettings { val sc = app.isolatedSettings(key).closing(); until("here") { sc.picture.value.presets != null || sc.picture.value.state != null }; return sc }
    /** Refused with [question] until a yes comes, then [ok]. */
    private fun Bed.asks(type: String, question: String, ok: String) { refuse(type) { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) refused(question) else null }; answer(type) { ok(ok) } }

    @Test fun `T-1·1 the slider sets its places at once, and no limit only after the server's question`() {
        val b = bed(); val sc = b.settings(); val l = { sc.picture.value.limit!! }
        assertEquals(listOf(1, 3, 5, 10, null), l().choices.map { it.value }); assertEquals(1, l().choices.count { it.chosen })
        b.asks("sealed.limit.set", "sealed.limit.set.answer~needs-confirmation", "sealed.limit.set.answer"); sc.limit(7); sc.limit(null)
        b.until("asked") { sc.picture.value.question != null }; assertTrue("usage" in sc.picture.value.question!!.says); sc.no(); never("without a yes") { b.requestsOf("sealed.limit.set").size > 1 }
        sc.limit(null); b.until("again") { sc.picture.value.question != null }; sc.yes(); b.until("saved") { l().press is Press.Done }; assertEquals(3, b.requestsOf("sealed.limit.set").size)
        b.live.event("settings_changed~unknown-words"); b.until("not known") { l().now == "Set by a newer app" }; assertTrue(l().choices.none { it.chosen })
    }

    @Test fun `T-1·6 TS-5 three ways, always only after a yes, and no internet for agents without one`() {
        val b = bed(); val sc = b.settings(); assertEquals(listOf(IsolatedNote.NotTold, IsolatedNote.MayOffer, IsolatedNote.Always), sc.picture.value.note!!.choices.map { it.value })
        b.asks("isolated_note.set", "isolated_note.set.answer~needs-confirmation", "isolated_note.set.answer"); sc.note(IsolatedNote.Always); b.until("asked") { sc.picture.value.question != null }; sc.yes(); b.until("saved") { sc.picture.value.note!!.press is Press.Done }; assertEquals("always", b.requestsOf("isolated_note.set").last().s("note"))
        b.answer("settings.change") { b.ok("settings.change.answer") }; sc.agentsNoInternet(true); b.until("sent") { b.requestsOf("settings.change").size == 1 }; assertEquals("agents_no_internet", b.requestsOf("settings.change").single().s("setting"))
    }

    @Test fun `TS-137 while isolated sessions are always used, what that can't catch stands beside it, and what workflows do is chosen there`() {
        val b = bed(); val sc = b.settings(); assertEquals(null, sc.picture.value.always, "nothing to say while it is off")
        b.live.event("settings_changed~isolated-by-itself"); b.until("on") { sc.picture.value.always != null }; val a = { sc.picture.value.always!! }
        assertEquals(b.refused("isolated_note.set.answer~needs-confirmation").o("confirmation").s("warning"), a().cantCatch); assertTrue("Codex" in a().codex)
        val near = listOf(a().cantCatch, a().codex, a().workflows!!.says, a().workflows!!.spoken) + sc.picture.value.note!!.let { n -> listOf(n.says, n.spoken) + n.choices.map { it.says } }
        assertTrue(near.none { t -> listOf("nothing can", "every agent", "everything is", "always safe").any { it in t.lowercase() } }, near.toString())
        assertEquals(listOf(IsolatedWorkflows.Ask, IsolatedWorkflows.Off), a().workflows!!.choices.map { it.value }); assertEquals(IsolatedWorkflows.Ask, a().workflows!!.choices.single { it.chosen }.value)
        b.answer("isolated_note.set") { b.ok("isolated_note.set.answer") }; sc.workflows(IsolatedWorkflows.Off); b.until("sent") { a().workflows!!.press is Press.Done }; val r = b.requestsOf("isolated_note.set").single(); assertEquals("always", r.s("note")); assertEquals("off", r.s("workflows")); assertEquals(null, sc.picture.value.question)
        b.live.event(b.fx("settings_changed~isolated-by-itself") { it.o("settings")["isolatedWorkflows"] = jstr("off") }); b.until("off") { a().workflows!!.choices[1].chosen }
        b.asks("isolated_note.set", "isolated_note.set.answer~needs-confirmation", "isolated_note.set.answer"); sc.workflows(IsolatedWorkflows.Ask); b.until("back asks") { sc.picture.value.question != null }; sc.no(); never("without a yes") { b.requestsOf("isolated_note.set").size > 2 }
        b.live.event(b.fx("settings_changed~isolated-by-itself") { it.o("settings")["isolatedNote"] = jstr("may_offer"); it.o("settings").members.remove("isolatedWorkflows") }); b.until("gone with it") { sc.picture.value.always == null }; sc.workflows(IsolatedWorkflows.Off); never("without always") { b.requestsOf("isolated_note.set").size > 2 }
    }

    @Test fun `always that can't be is said in the server's words, and nothing is set`() {
        val b = bed(); val sc = b.settings()
        for (n in listOf("cannot", "agent-too-old", "off")) { b.refuse("isolated_note.set") { b.refused("isolated_note.set.answer~$n") }; sc.note(IsolatedNote.Always); val says = b.refused("isolated_note.set.answer~$n").s("says"); b.until(n) { (sc.picture.value.note!!.press as? Press.Refused)?.says == says } }
        assertEquals(null, sc.picture.value.always)
    }

    @Test fun `T-12·8 a preset is made with the form, says what is wrong, and goes whole with what was seen`() {
        val b = bed(); val sc = b.settings(); b.answer("isolated_choices.change") { b.ok("isolated_choices.change.answer") }; sc.newPreset("/home/priya/code/choirbook"); val e = { sc.picture.value.editing!! }; b.until("editing") { sc.picture.value.editing != null }
        assertFalse(e().save.can); sc.save(); never("nameless") { b.requestsOf("isolated_choices.change").isNotEmpty() }
        sc.name("Careful"); b.until("name") { e().save.can }; sc.reach(IsolatedReach.Places); b.until("needs one") { !e().save.can }; assertNotNull(sc.addPlace("https://x")); assertEquals(null, sc.addPlace("docs.python.org")); sc.list("packages", true); sc.minutes(60); b.until("can") { e().save.can && e().form.minutes.single { it.chosen }.minutes == 60 }
        sc.save(); b.until("closed") { sc.picture.value.editing == null }
        val r = b.requestsOf("isolated_choices.change").single(); assertEquals("ch-7", r.s("basedOn")); val c = r.o("change"); assertEquals("put_preset", c.s("kind")); assertEquals("Careful", c.s("name")); assertEquals("places", c.o("what").o("less").s("network")); assertTrue(c.s("presetId")!!.startsWith("ps-"))
    }

    @Test fun `TS-65 the yes is for what was shown, a change after the question drops it, and a list changed meanwhile keeps what was written`() {
        val b = bed(); val sc = b.settings(); sc.editList("ls-docs"); b.until("editing") { sc.picture.value.editingList != null }; b.asks("isolated_choices.change", "isolated_choices.change.answer~wider-for-agents", "isolated_choices.change.answer")
        sc.agentsMay(true); b.until("on") { sc.picture.value.editingList!!.agentsMay }; sc.save(); b.until("asked") { sc.picture.value.question != null }; assertTrue("docs.python.org" in sc.picture.value.question!!.says && "Anybody can put" in sc.picture.value.question!!.warning!!)
        sc.addPlace("evil.example.org"); b.until("dropped") { sc.picture.value.question == null }; sc.yes(); never("the old yes") { b.requestsOf("isolated_choices.change").size > 1 }
        b.refuse("isolated_choices.change") { b.refused("isolated_choices.change.answer~changed-meanwhile") }; sc.save(); b.until("stale") { sc.picture.value.editingList!!.takeNew != null }; assertFalse(sc.picture.value.editingList!!.save.can); assertTrue(sc.picture.value.editingList!!.places.any { it.name == "evil.example.org" })
        b.live.event(b.fx("isolated_choices_changed") { it.o("choices")["revision"] = jstr("ch-9") }); b.until("new") { b.app.connections.view(b.key)!!.value.picture!!.isolatedChoices!!.revision == "ch-9" }; assertFalse(sc.picture.value.editingList!!.save.can)
        sc.takeNew(); b.until("looked") { sc.picture.value.editingList!!.save.can }; val n = b.requestsOf("isolated_choices.change").size; sc.save(); b.until("sent") { b.requestsOf("isolated_choices.change").size == n + 1 }; assertEquals("ch-9", b.requestsOf("isolated_choices.change").last().s("basedOn"))
    }

    @Test fun `TS-59 TS-61 a list shows how each place may be used and what is wrong with it, and one that came with the program is put back`() {
        val b = bed { s -> (s.o("isolatedChoices").a("lists").items[2] as JsonObject).a("places").items.add(jobj("name" to jstr("xn--bcher-kva.example"), "how" to jstr("one_newer"), "warns" to jarr(jstr("one_newer")))) }; val sc = b.settings(); val l = sc.picture.value.lists!!
        assertTrue(l[1].places.all { it.how == "may fetch there, not send" && it.warns.any { w -> "anybody can put" in w } }); assertFalse(l[1].remove.can); assertTrue(l[0].remove.can); assertEquals("Restore the original", l[0].removeLabel)
        l[2].places.last().let { assertTrue("bücher" in it.name && "newer app" in it.how && it.warns.isNotEmpty()) }
        b.answer("isolated_choices.change") { b.ok("isolated_choices.change.answer") }; sc.removeList("packages"); b.until("asked") { sc.picture.value.question != null }; assertEquals(0, b.requestsOf("isolated_choices.change").size); sc.yes(); b.until("sent") { b.requestsOf("isolated_choices.change").size == 1 }; assertEquals("remove_list", b.requestsOf("isolated_choices.change").single().o("change").s("kind"))
    }

    @Test fun `TS-81 only copies that aren't needed go together, and one whose work isn't back goes only by itself`() {
        val b = bed(); b.answer("sealed.kept.read") { b.ok("sealed.kept.read.answer") }; val sc = b.settings(); sc.readRoom(); b.until("read") { sc.picture.value.room != null }; val r = sc.picture.value.room!!
        val may = r.groups.flatMap { it.copies }.filter { it.together }.map { it.sessionId.value }; assertTrue("a3a3a3a3-glance" !in may && may.size >= 3); assertTrue(r.groups.flatMap { it.copies }.filter { !it.together }.isNotEmpty())
        b.asks("sealed.kept.discard", "sealed.kept.discard.answer~needs-confirmation", "sealed.kept.discard.answer~one-left"); sc.throwTogether(); b.until("asked") { sc.picture.value.question != null }; sc.yes(); b.until("freed") { sc.picture.value.room!!.throwPress is Press.Done }
        val q = b.requestsOf("sealed.kept.discard").last(); assertEquals(may, q.o("what").a("sessionIds").items.map { it.text().trim('"') }); assertEquals("kr-12", q.s("basedOn")); assertTrue("kept" in (sc.picture.value.room!!.throwPress as Press.Done).says)
        b.until("read again") { b.requestsOf("sealed.kept.read").size == 2 }
        b.asks("sealed.work.discard", "sealed.work.discard.answer~needs-confirmation", "sealed.work.discard.answer"); sc.throwOne(SessionId("a3a3a3a3-glance")); b.until("its own question") { sc.picture.value.question != null }; sc.yes(); b.until("gone") { b.requestsOf("sealed.work.discard").size == 2 }
    }

    @Test fun `a copy in a state only a newer server knows never goes with the others`() {
        val b = bed(); b.answer("sealed.kept.read") { b.ok("sealed.kept.read.answer~unknown-work") }; val sc = b.settings(); sc.readRoom(); b.until("read") { sc.picture.value.room != null }
        val known = setOf("Nothing was changed in it", "Applied and committed", "Applied, in your files"); assertTrue(sc.picture.value.room!!.groups.flatMap { it.copies }.all { it.together == (it.work in known) }); assertTrue(sc.picture.value.room!!.groups.flatMap { it.copies }.any { !it.together })
    }

}
