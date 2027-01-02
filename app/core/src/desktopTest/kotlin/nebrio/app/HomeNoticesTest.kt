package nebrio.app

import nebrio.home.WordsHome
import nebrio.home.WordsServers
import nebrio.home.WordsPairing
import nebrio.isolated.WordsIsolated
import nebrio.later.WordsLater
import nebrio.manage.testing.Bed
import nebrio.manage.testing.installedBefore
import nebrio.model.common.*
import nebrio.model.connection.*
import nebrio.model.sealed.LeftWork
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryDevice
import nebrio.talk.Words
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** Home, the banners, what is set for later, and a desktop that is never called a phone. */
class HomeNoticesTest : Base() {
    private val copy = SessionId("d4e5f6a7-lists")
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private fun Bed.card(id: SessionId) = home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }

    @Test fun `a session that has ended ends no more, whatever times it still has`() {
        val b = bed(); fun send(ended: Boolean) = b.live.event(b.fx("session_changed~ten-minutes-left") { e -> val s = e.o("session"); s["asks"] = jarr(); s["state"] = if (ended) jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) else jobj("kind" to jstr("under_way"), "because" to jstr("main"))
            if (ended) s.o("sealed")["overBecause"] = jstr("time_up") })
        send(false); b.until("ends") { b.card(copy).toString().contains("nds in") }; send(true); b.until("ended") { !b.card(copy).toString().contains("nds in") }
        never("fifteen more minutes") { b.app.session(b.key, copy).picture.value.toString().contains("15 more minutes") }
    }

    @Test fun `words that a session ends soon follow once the more pressing banner has gone`() {
        val b = bed()
        // All of them: what is about accounts, providers and the app comes by a way of its own, and one told late would be a banner.
        b.until("the snapshot's own are told") { b.home.alerts.notifications.value.map { it.id.substringBefore('|') }.containsAll(listOf("ask", "acct", "prov", "app")) }; b.w.device.onScreenFlow.value = true; b.until("in front") { b.app.inFront.value }
        fun iso(edit: (JsonObject) -> Unit) = b.live.event(b.fx("session_changed~another-server-own-question") { e -> e.o("session")["id"] = jstr("iso-q"); edit(e.o("session")) })
        fun name() = b.home.alerts.banner.value?.notification?.sessionId?.value
        iso { s -> s["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")); s["menu"] = null }; b.until("at work") { b.card(SessionId("iso-q")) != null }; never("a banner yet") { b.home.alerts.banner.value != null }
        iso { }; b.until("the question's banner") { name() == "iso-q" }; val first = b.home.alerts.banner.value!!
        b.live.event(b.fx("session_changed~ten-minutes-left") { e -> e.o("session")["asks"] = jarr(); e.o("session")["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")) })
        never("over it") { b.home.alerts.banner.value?.id != first.id }; b.home.alerts.dismissBanner(); b.until("follows") { b.home.alerts.banner.value?.id?.startsWith("end|") == true }
        b.home.alerts.dismissBanner(); never("comes twice") { b.home.alerts.banner.value?.id?.startsWith("end|") == true }
    }

    @Test fun `TS-114 what was set for later and is lost is said, with how many or without, until a list comes that is whole`() {
        val b = bed(); val w = b.app.waiting().closing(); b.live.event("schedules_changed~lost"); b.until("four") { w.picture.value.toString().contains(WordsLater.lost(4, "attic-box")) }; assertTrue("Schedule again" in WordsLater.lost(4, "attic-box"))
        b.live.event(b.fx("schedules_changed~lost") { it["lost"] = jnum(0) }); b.until("not counted") { w.picture.value.toString().contains(WordsLater.lost(0, "attic-box")) }; assertFalse("0" in WordsLater.lost(0, "attic-box"))
        b.live.event("schedules_changed~own-question"); b.until("whole") { !w.picture.value.toString().contains("couldn't be read") && w.picture.value.toString().contains("Print every part once") }
    }

    @Test fun `closed files left out of a kept patch are named, a few of many, each on one line`() {
        val few = WordsIsolated.left(LeftWork.Kept(2, 900, 0, 1, listOf(".env", "a\nb"))); assertEquals("2 files it hadn't committed, kept as a patch of 900 bytes. Missing from it, since they are closed: .env, a b", few)
        val many = WordsIsolated.left(LeftWork.Kept(9, 900, 0, 1, (1..9).map { "k$it" })); assertTrue("k5" in many && "k6" !in many && "and 4 more" in many, many); assertFalse("closed" in WordsIsolated.left(LeftWork.Kept(2, 900, 0, 1, emptyList())))
    }

    @Test fun `on a desktop nothing says phone of itself, and on a phone all is as it was`() {
        val f = listOf(PairingFailure.NotReached(OfflineReason.PHONE_NO_NETWORK, emptyMap()), PairingFailure.LinkTooLong(4096), PairingFailure.NotAPairingLink)
        fun all(d: Boolean) = listOf(WordsHome.offlineReason(OfflineReason.PHONE_NO_NETWORK, MachineKind.Linux, null, "attic", null, d), WordsHome.offlineNext(OfflineReason.PHONE_NO_NETWORK, MachineKind.Linux, null, d), WordsHome.unpairedTitle("attic", d), WordsHome.keyGone("attic", d),
            WordsHome.outOfReach("attic", d), WordsHome.searchedPhoneOnly(d), WordsHome.searchedPhoneOnlyFor(listOf("attic"), d), WordsHome.serverGone(d), WordsHome.diskFull(d), WordsServers.basicPage(d), WordsServers.forgetAsk("attic", d), WordsServers.forgotTold("attic", d),
            WordsServers.forgotStillListed("attic", d), WordsServers.lostPhone(d), Words.serverForgotten(d), Words.chatNotHeld("attic", d), Words.fileUnreadable("x", d), Words.sealedNoFiles(d), Words.laterNote(d), Words.sizeFrom("this_device", d), Words.terminalEnded("device_removed", d)) + f.map { WordsPairing.failure(it, "attic", d).toString() }
        val said = all(true).filterNotNull(); said.forEach { assertFalse(Regex("\\b(this|the|This|The) phone\\b").containsMatchIn(it!!), it) }; assertTrue(all(false).filterNotNull().count { "phone" in it.lowercase() } > 12)
    }

    @Test fun `a desktop app says it of itself on its own screens`() {
        val b = Bed(world = World(app = installedBefore(), device = InMemoryDevice(desktop = true)), edit = { everything()(it) }).closing(); b.home.servers.openPage(b.key); b.until("page") { b.home.servers.picture.value.page != null }
        b.g.refuse(); b.live.drop(); b.until("away") { !b.app.connections.view(b.key)!!.value.live }; b.home.servers.confirmForget(b.key); b.until("asked") { b.home.servers.picture.value.toString().contains("Remove ") }
        assertFalse(Regex("\\bthis phone\\b", RegexOption.IGNORE_CASE).containsMatchIn(b.home.servers.picture.value.toString()), b.home.servers.picture.value.toString().take(3000))
    }

    @Test fun `where a message came from has a name for each kind of device`() {
        assertEquals(listOf("by phone", "by the desktop app", "scheduled", "typed in the terminal"), listOf("phone", "desktop", "scheduled", "terminal").map(Words::from))
    }

    @Test fun `an ask keeps its kind while its server is away, and nothing can be answered`() {
        val b = bed(); val led = SessionId("6b1f0e2a-choirbook"); b.until("asked") { b.card(led)?.ask != null }; val kind = b.card(led)!!.ask!!.kind; assertEquals(nebrio.home.AskButtons.Kind.Tool, kind)
        b.g.refuse(); b.live.drop(); b.until("away") { !b.app.connections.view(b.key)!!.value.live }; b.until("no button") { b.card(led)?.ask?.let { it.allow == null && it.refuse == null } == true }; assertEquals(kind, b.card(led)!!.ask!!.kind)
    }

    @Test fun `a commit names its own files, and each opens as that commit has it`() {
        val b = bed(); b.answer("changes.follow") { r -> b.ok("changes.follow.answer~commits-with-files").also { it["target"] = r.members["target"] } }; val x = b.app.changes(b.key, SessionId("6b1f0e2a-choirbook")).closing(); b.until("read") { x.picture.value.places.isNotEmpty() }
        x.openCommit(x.picture.value.places[0].commits!!.lines[0].key); b.until("open") { x.picture.value.commit != null }; assertEquals(listOf("src/staves/measure.ts", "src/pages.ts", "docs/printing.md"), x.picture.value.commit!!.known.map { it.path })
        x.open(x.picture.value.commit!!.known[2].key); b.until("asked for") { b.requestsOf("changes.diff").isNotEmpty() }; assertTrue("9f9f9f9f" in b.requestsOf("changes.diff").single().text())
    }

    @Test fun `a read step opens the file the server names, not the one its summary seems to`() {
        val b = bed(); val step = Fixtures.obj("chat.page.answer~file-named").o("ok").a("entries").items[0] as JsonObject; step.o("summary")["text"] = jstr("Read /etc/other.txt")
        b.answer("chat.follow") { b.ok("chat.follow.answer").also { it["entries"] = jarr(step) } }; val sc = b.app.session(b.key, SessionId("6b1f0e2a-choirbook"))
        b.until("shown") { sc.picture.value.chat.toString().contains("/home/priya/code/choirbook/notes/tuning.md") }; assertFalse(Regex("OnComputer\\(path=/etc/other").containsMatchIn(sc.picture.value.chat.toString()))
    }

    @Test fun `TS-114 a schedule refused because the agent would ask its own questions says so`() {
        val says = Fixtures.obj("schedule.put.answer~own-questions").o("refused").s("says")!!; assertEquals(says, refusedWords("schedule.put.answer~own-questions")); assertTrue("23:40" in says && "Answer it in the app first." in says, says)
    }
    private fun refusedWords(b: String): String { val o = Fixtures.obj(b); val q = (nebrio.model.wire.Interpreter.readRequest(Fixtures.text("schedule.put.request")) as nebrio.model.wire.Decoded.Ok).value; o["requestId"] = jstr(q.requestId.value)
        return WordsLater.refusal((nebrio.model.wire.Interpreter.outcome(o.text(), q) as nebrio.model.common.Outcome.Refused).refusal, "attic-box") }
}
