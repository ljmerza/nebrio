package nebrio.together

import nebrio.isolated.IsolatedReach
import nebrio.later.WaitingLine
import nebrio.later.Occasion
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.sessions.SessionSummary
import nebrio.sealing.SealedSwitchLine
import nebrio.talk.StartSheet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** The one switch for the internet of isolated sessions: off until a person turned it on, whoever starts one and however. */
class InternetTest : Bed() {
    private fun sealed(p: Phone, key: ServerKey, id: SessionId): SessionSummary.Sealed = p.session(key, id)!!.sealed!!
    private fun none(s: SessionSummary.Sealed) = s.less?.noInternet == true
    private fun switch(p: Phone, key: ServerKey, then: (nebrio.sealing.SealedScreen, () -> SealedSwitchLine?) -> Unit) { val s = p.app.sealed(key); then(s) { s.picture.value.switches.firstOrNull { it.which == SealedSwitchLine.Which.Internet } }; s.close() }
    private fun StartSheet.isolated(): StartSheet {
        eventually("isolation offered", more = { "${picture.value}" }) { picture.value!!.sealedOffer.can }; sealed(true)
        eventually("its form", more = { "${picture.value}" }) { picture.value!!.isolated != null }; return this
    }
    /** Starts one from the command line and gives its id. */
    private fun started(h: Host, folder: String, vararg args: String, below: SessionId? = null): SessionId {
        val r = h.cli("sealed", *args, "--no-follow", yes = 3, cwd = java.io.File(h.projects, folder), below = below); assertEquals("$r", 0, r.code)
        return SessionId(Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}").find(r.out)?.value ?: throw AssertionError("$r"))
    }

    @Test fun `it is off at first for the sheet, the command line, an agent and the line, is asked about once, and then each start chooses`() {
        val h = host(Computer(docker = true)); for (n in listOf("shop", "mill", "barn", "loft", "yard", "well")) h.project(n, "a.txt" to "1")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val o = p.app.isolatedSettings(key); o.until("settings") { limit?.offer?.can == true }; o.limit(10); o.until("ten at a time") { limit!!.choices.first { it.chosen }.value == 10 }; o.close()
        switch(p, key) { _, line -> eventually("the switch, off") { line()?.on == false } }
        // The sheet shows what it could reach, that it can't be chosen, and the way to the switch.
        val a = p.begin(key, "${h.projects}/shop", "From the sheet") { sh ->
            val f = sh.isolated().picture.value!!.isolated!!
            assertTrue("${f.internetShut}", f.internetShut!!.says.contains("attic-box") && !f.offerOf(IsolatedReach.Internet).can && !f.offerOf(IsolatedReach.HomeNetwork).can && f.reach.single { it.chosen }.reach == IsolatedReach.NoInternet)
        }
        a.shows("its answer", 60) { says("Seen to: ") }; assertTrue(none(sealed(p, key, a.sessionId.value)))
        // By command: asked for it is refused, without a word it has none, and says so.
        val no = h.cli("sealed", "Ask for it", "--internet", "--no-follow", yes = 3, cwd = java.io.File(h.projects, "mill")); assertEquals("$no", 69, no.code)
        val b = started(h, "mill", "By command"); eventually("listed", 30) { p.session(key, b) != null }; assertTrue(none(sealed(p, key, b)))
        // An agent hears it once in plain words, and may start one without.
        val agent = p.begin(key, "${h.projects}/barn", "hello"); val by = agent.sessionId.value
        val refused = h.cli("sealed", "Ask for it", "--internet", "--no-follow", cwd = java.io.File(h.projects, "mill"), below = by); assertEquals("$refused", 69, refused.code)
        assertTrue("$refused", (refused.out + refused.err).contains("internet"))
        val alone = h.cli("sealed", "internet", "on", yes = 3, below = by); assertTrue("an agent can't turn it on: $alone", alone.code != 0)
        val c = started(h, "loft", "By an agent", below = by); eventually("listed", 30) { p.session(key, c) != null }; assertTrue(none(sealed(p, key, c)))
        // Asked about once: a no leaves it off, a yes holds for every start from then on.
        switch(p, key) { s, line ->
            s.switch(SealedSwitchLine.Which.Internet, true); eventually("asked") { s.picture.value.question != null }
            assertTrue("${s.picture.value.question}", s.picture.value.question!!.toString().contains("send away"))
            s.no(); eventually("nothing changed") { s.picture.value.question == null && line()?.on == false }
        }
        p.turnInternetOn(key)
        val d = p.begin(key, "${h.projects}/well", "With it") { sh ->
            sh.isolated(); eventually("the internet can be chosen", more = { "${sh.picture.value!!.isolated}" }) { sh.picture.value!!.isolated!!.let { it.internetShut == null && it.offerOf(IsolatedReach.Internet).can } }
            sh.isolatedReach(IsolatedReach.Internet); eventually("chosen") { sh.picture.value!!.isolated!!.reach.single { it.chosen }.reach == IsolatedReach.Internet }
        }
        eventually("it has it", 30, { "${p.session(key, d.sessionId.value)}" }) { !none(sealed(p, key, d.sessionId.value)) }
        val e = started(h, "yard", "By command with it", "--internet"); eventually("listed", 30) { p.session(key, e) != null }; assertTrue(!none(sealed(p, key, e)))
        assertTrue("those from before keep what they had", none(sealed(p, key, a.sessionId.value)) && none(sealed(p, key, b)))
    }

    @Test fun `turned off, what has it is named and can be ended, what waits and is set for later stands still, and one comes back only without`() {
        val h = host(Computer(docker = true)); for (n in listOf("shop", "mill", "barn", "loft")) h.project(n, "a.txt" to "1")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key); p.turnInternetOn(key)
        val a = p.begin(key, "${h.projects}/shop", "Has it") { it.isolated().isolatedReach(IsolatedReach.Internet) }; a.shows("its answer", 60) { says("Seen to: ") }
        val id = a.sessionId.value; assertTrue(!none(sealed(p, key, id)))
        // One set for tomorrow, with the internet.
        val sh = p.app.talk.sheet; p.app.talk.newSessions.begin(key, "${h.projects}/loft", "Tomorrow", emptyList())
        eventually("the sheet") { sh.picture.value?.text == "Tomorrow" }; sh.isolated().isolatedReach(IsolatedReach.Internet)
        eventually("can be set for later", more = { "${sh.picture.value}" }) { sh.picture.value?.later?.can == true }
        p.app.startLater(); eventually("when") { p.app.scheduleForm.value != null }; val f = p.app.scheduleForm.value!!
        f.kind(Occasion.Once); f.date(LocalDate.now().plusDays(1)); f.time("08:00"); eventually("can be set", more = { "${f.picture.value}" }) { f.picture.value.save.can }
        f.save(); eventually("set", 30, { "${f.picture.value}" }) { f.picture.value.question?.let { f.yes() }; f.picture.value.saved }; p.app.closeSchedule()
        val list = p.app.waiting(key)
        fun set() = list.picture.value.lines.single()
        eventually("it waits", more = { "${list.picture.value}" }) { set().mark == WaitingLine.Mark.Waiting }
        // One in the line, with the internet: the only place is taken.
        val o = p.app.isolatedSettings(key); o.until("settings") { limit?.offer?.can == true }; o.limit(1); o.until("the limit is one") { limit!!.choices.first { it.chosen }.value == 1 }; o.close()
        val first = started(h, "mill", "Holds the place", "--internet"); eventually("listed", 30) { p.session(key, first) != null }
        h.order("cliBegin", "as" to "waits", "args" to arr("sealed", "Waiting for a free place", "--internet", "--wait"), "cwd" to "${h.projects}/barn", "answers" to arr(true, true, true))
        fun line() = p.picture(key).sealedLine?.waiting.orEmpty()
        eventually("one in the line", 30, { "${h.order("cliSaid", "as" to "waits")}" }) { line().size == 1 }
        switch(p, key) { s, now ->
            eventually("on") { now()?.on == true }; s.switch(SealedSwitchLine.Which.Internet, false)
            eventually("off, without a question", more = { "${s.picture.value}" }) { now()?.on == false && s.picture.value.question == null }
            eventually("those that still have it are named", more = { "${s.picture.value}" }) { s.picture.value.stillOut?.sessions?.toSet() == setOf(id, first) }
            eventually("the one in the line waits for it, and holds nobody up", 20, { "${p.app.home.home.picture.value.line}" }) { p.app.home.home.picture.value.line.single().rows.single().state == "Waiting for the internet" }
            eventually("what is set for later stands, and says why", 20, { "${set()}" }) { set().mark == WaitingLine.Mark.Stopped && set().toString().contains("needs the internet") }
            s.endThem(); eventually("both ended", 40, { "${s.picture.value.stillOut}" }) { listOf(id, first).all { sealed(p, key, it).more!!.overBecause != null } }
        }
        // Brought back it has none, for good, and only on the person's word.
        eventually("can be picked up", 20, { "${a.now.changes.pickUp}" }) { a.now.changes.pickUp.can }; a.changes.pickUp()
        a.shows("refused, with the way without", 30) { now.changes.confirmation?.let { changes.confirm() }; now.changes.goWithout != null }
        a.changes.goWithoutInternet(); a.shows("it runs again", 60) { now.changes.confirmation?.let { changes.confirm() }; p.session(key, id)?.sealed?.let { none(it) && it.more!!.overBecause == null } == true }
        // On again, both go on by themselves; that one stays without.
        p.turnInternetOn(key)
        eventually("the one in the line begins", 60, { "${line()}" }) { line().isEmpty() }
        eventually("the one for tomorrow waits again", 20, { "${set()}" }) { set().mark == WaitingLine.Mark.Waiting }
        assertTrue(none(sealed(p, key, id))); list.close()
    }
}
