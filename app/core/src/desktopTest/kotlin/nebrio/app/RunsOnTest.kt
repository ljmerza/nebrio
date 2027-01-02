package nebrio.app

import nebrio.manage.*
import nebrio.manage.testing.Bed
import nebrio.model.accounts.EntryKind
import nebrio.model.accounts.ISOLATED_SIGN_IN
import nebrio.model.common.AgentKind
import nebrio.model.connection.ServerPicture
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What Claude Code runs on: the one list, the one form, and what a start and a move choose from. */
class RunsOnTest : Base() {
    private fun bed(): Bed = Bed(edit = { snap ->
        everything()(snap)
        snap.o("server")["features"] = jarr(*(snap.o("server").a("features").items + jstr("runs_on")).toTypedArray())
        snap["runsOn"] = Fixtures.obj("runs_on_changed").members["runsOn"]
    }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live }; b.live.event(b.fx("accounts_changed")); b.answer("runs_on.services") { b.ok("runs_on.services.answer") } }
    private fun Bed.page(): AgentAccountsScreen = app.agentAccounts(key, AgentKind.ClaudeCode).closing().also { sc -> until("the list") { sc.picture.value.entries?.isNotEmpty() == true && sc.picture.value.accounts.size == 2 } }
    private fun Bed.form(kind: EntryKind): ProviderEntry = m.providerEntry(key, null, kind).closing()
    private fun Bed.owner() = until("the owner") { app.owner.question.value != null }.let { app.owner.yes() }

    // ---- the list

    @Test fun `one list - subscriptions and what has a key, one marked for new sessions, and nothing of an allowance`() {
        val b = bed(); val p = b.page().picture.value
        assertEquals(WordsRunsOn.title, p.title); assertEquals(WordsRunsOn.bring, p.addLabel)
        assertEquals(1, p.accounts.count { WordsRunsOn.forNew in it.marks } + p.entries!!.count { it.forNew })
        assertTrue(p.accounts.none { WordsAgentAccounts.inUse in it.marks })
        val relay = p.entries!!.single { it.entryId == "pv-basalt" }
        assertTrue(relay.needsLook); assertEquals("Insufficient balance.", relay.says); assertTrue(relay.use.can); assertTrue("You pay" in relay.paid)
        assertTrue(p.entries!!.single { it.entryId == "pv-loft" }.notIsolated!!.contains("https"))
    }

    @Test fun `changing what new sessions start on asks the owner, then the server, and goes for what was seen`() {
        val b = bed(); val sc = b.page()
        b.refuse("runs_on.use") { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) b.refused("runs_on.use.answer~needs-confirmation") else null }
        b.answer("runs_on.use") { b.ok("runs_on.use.answer") }
        sc.use("pv-direct"); b.owner(); b.until("the server asks") { sc.picture.value.question != null }; sc.yes()
        b.until("done") { b.requestsOf("runs_on.use").size == 2 && sc.picture.value.entries!!.single { it.entryId == "pv-direct" }.press is Press.Done }
        val r = b.requestsOf("runs_on.use").last(); assertEquals("ro-r7", r.s("basedOn")); assertEquals("pv-direct", r.s("entryId"))
        assertTrue(b.requestsOf("accounts.use").isEmpty())
    }

    @Test fun `the one for new sessions can't be removed, and says what to do first`() {
        val b = bed(); b.live.event(b.fx("runs_on_changed") { e -> e.o("runsOn").a("entries").items.map { it as JsonObject }.forEach { it["forNew"] = jbool(it.s("entryId") == "pv-basalt") } })
        val sc = b.page(); b.until("moved") { sc.picture.value.entries!!.single { it.entryId == "pv-basalt" }.forNew }
        val relay = sc.picture.value.entries!!.single { it.entryId == "pv-basalt" }; assertFalse(relay.use.can); assertFalse(relay.remove.can)
        sc.remove("pv-basalt"); never("removed") { b.requestsOf("provider.remove").isNotEmpty() }
    }

    // ---- adding

    @Test fun `adding asks first what it is - a subscription goes on here, the rest to the form`() {
        val b = bed(); val sc = b.page(); assertNull(sc.picture.value.choosing)
        sc.startAdding(); b.until("what is it") { sc.picture.value.choosing != null }; assertNull(sc.picture.value.adding)
        assertEquals(listOf(EntryKind.Subscription, EntryKind.AnthropicKey, EntryKind.OpenRouter, EntryKind.Service, EntryKind.OwnAddress), sc.picture.value.choosing!!.map { it.kind })
        assertFalse(sc.choose(EntryKind.Service)); b.until("away") { sc.picture.value.choosing == null }; assertNull(sc.picture.value.adding)
        sc.startAdding(); assertTrue(sc.choose(EntryKind.Subscription)); b.until("its form") { sc.picture.value.adding != null }
    }

    @Test fun `a service is chosen from the server's list, fills in its address, and says who sees and who is paid before the key`() {
        val b = bed(); val f = b.form(EntryKind.Service)
        b.until("the services") { f.picture.value.services?.isNotEmpty() == true }
        val names = f.picture.value.services!!.map { it.name }; assertEquals(names.sortedBy { it.lowercase() }, names); assertTrue("OpenRouter" !in names)
        f.chooseService("kimi"); b.until("filled in") { f.picture.value.address == "https://api.moonshot.ai/anthropic" }
        val p = f.picture.value; assertNull(p.services); assertEquals(2, p.addresses.size); assertTrue(p.toKnow.any { "sees" in it }); assertTrue(p.toKnow.any { "You pay" in it }); assertEquals("Kimi (Moonshot)", p.name)
        // Another address isn't that service any more, and nothing of it is said then.
        f.setAddress("https://quaver.example/v1"); b.until("another") { f.picture.value.toKnow.none { "Moonshot" in it } }; assertEquals(WordsRunsOn.ownSees, f.picture.value.toKnow.first())
    }

    @Test fun `a key for Anthropic has no address, a service that takes any word asks for no key, and one that needs one does`() {
        val b = bed(); val key = b.form(EntryKind.AnthropicKey); assertFalse(key.picture.value.asksAddress)
        key.setName("Press key"); assertEquals(setOf("key"), key.localProblems().keys)
        val f = b.form(EntryKind.Service); b.until("the services") { f.picture.value.services != null && f.picture.value.services!!.isNotEmpty() }
        f.chooseService("ollama"); assertEquals(emptySet<String>(), f.localProblems().keys); f.save()
        b.until("saved") { b.requestsOf("provider.save").size == 1 }; assertEquals("ollama", b.requestsOf("provider.save").single().s("serviceId"))
        f.chooseAgain(); f.chooseService("deepseek"); assertEquals(setOf("key"), f.localProblems().keys)
    }

    @Test fun `without the list of services an address and a key still do`() {
        val b = bed(); b.refuse("runs_on.services") { b.refused("runs_on.use.answer~busy") }; val f = b.form(EntryKind.Service)
        b.until("said") { f.picture.value.servicesNote == WordsRunsOn.servicesLost }; assertNull(f.picture.value.services); assertTrue(f.picture.value.asksAddress)
    }

    // ---- a session

    private fun Bed.seen(): ServerPicture = app.connections.view(key)!!.value.picture!!
    private fun ServerPicture.claude(): SessionSummary = sessions.values.first { it.agent == AgentKind.ClaudeCode && it.sealed == null }

    @Test fun `a start chooses from the list, and an isolated one sees why some can't be used`() {
        val l = bed().seen().runsOn!!
        assertEquals("ac-usual", Entries.toStartOn(l, false, null).single { it.chosen }.entryId)
        assertEquals("pv-or", Entries.toStartOn(l, false, "pv-or").single { it.chosen }.entryId)
        val inside = Entries.toStartOn(l, true, null); assertEquals(ISOLATED_SIGN_IN, inside.single { it.chosen }.entryId)
        assertTrue(inside.filter { it.entryId.startsWith("ac-") }.all { !it.offer.can && it.offer.why != null }); assertTrue(inside.single { it.entryId == "pv-direct" }.offer.can)
    }

    @Test fun `TS-94 at a subscription's limit no other subscription is offered to go on with, a key is`() {
        val b = bed(); b.live.event(b.fx("session_changed~stopped-limit-goes-on")); b.until("stopped") { b.seen().sessions.values.any { it.providerId.value == "subscription" && nebrio.talk.SessionAccounts.heldUp(it) } }
        val p = b.seen(); val s = p.claude()
        val free = s.copy(stop = null); assertTrue(Entries.toMoveTo(free, p).any { it.entryId.startsWith("ac-") })
        val at = Entries.toMoveTo(p.sessions.values.first { nebrio.talk.SessionAccounts.heldUp(it) && it.providerId.value == "subscription" }, p); assertTrue(at.none { it.entryId.startsWith("ac-") }); assertTrue(at.any { it.entryId == "pv-direct" })
    }

    @Test fun `what a session runs on is said on its card only where there is more than one, on its page always`() {
        val p = bed().seen(); val s = p.claude().copy(stop = null, providerId = nebrio.model.common.ProviderId("pv-or"), providerName = "OpenRouter")
        assertEquals("OpenRouter", Entries.name(s, p, always = false))
        val one = p.copy(runsOn = p.runsOn!!.copy(entries = p.runsOn!!.entries.filter { it.entryId == "pv-or" }))
        assertNull(Entries.name(s, one, always = false)); assertEquals("OpenRouter", Entries.name(s, one, always = true))
        assertNull(Entries.name(s, p.copy(runsOn = null), always = true))
    }
}
