package nebrio.home

import nebrio.platform.*
import nebrio.platform.NetworkState
import nebrio.manage.TroubleAction
import nebrio.manage.TroubleCard
import nebrio.model.common.AgentKind
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Reachability
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.Gate
import nebrio.testing.a
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NoticesTest : Base() {
    private fun Kit.notices() = app.home.picture.value.notices
    private fun Kit.notice(kind: NoticeCard.Kind) = notices().firstOrNull { it.kind == kind }

    @Test fun `C-13 asleep - offline says the computer may be asleep and counts down to the next try`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.g.mode = Gate.Mode.Silent; p.g.frozen = true
        k.w.until("offline", 200_000, 1_000) { k.w.reach(p.key) is Reachability.Offline }
        // It may be found offline in the middle of a try: the countdown is there once that one has ended, with a second of it left at least.
        k.w.until("between two tries", 20_000, 1_000) { (k.w.reach(p.key) as? Reachability.Offline)?.nextTryAt?.let { it >= k.w.clock.now() + 1_000 } == true }
        k.eventually("counted down") { k.notice(NoticeCard.Kind.Offline)?.closer?.countdown?.endsWith(" until the next try") == true }
        val n = k.notice(NoticeCard.Kind.Offline)!!
        // One line with what is wanted; the rest is for whoever looks closer.
        assertTrue(n.title, n.title.contains("attic-box")); assertTrue(n.lines.isEmpty() && n.actions.isEmpty() && n.countdown == null)
        val c = n.closer!!
        assertTrue(c.lines.first(), c.lines.first().contains("asleep"))
        assertNotNull(c.countdown)
        assertTrue(c.countdown!!, Regex("(\\d+):(\\d+)").find(c.countdown!!)!!.destructured.let { (m, sec) -> m.toInt() * 60 + sec.toInt() } in 1..20)
        assertEquals(listOf(NoticeAction.Does.TryNow, NoticeAction.Does.ConnectionLog), c.actions.map { it.does })
        assertFalse("the only computer's is never folded away", n.canPutAway)
        // The sessions stay, faded.
        assertTrue(k.app.home.picture.value.groups.flatMap { it.cards }.all { it.faded })
        // Waking: connected at the next try.
        p.g.mode = Gate.Mode.Open; p.g.frozen = false
        k.app.home.act(n, c.actions.first())
        k.w.until("connected", 60_000, 1_000) { k.w.view(p.key).live }
        k.eventually("notice gone") { k.notice(NoticeCard.Kind.Offline) == null }
    }

    @Test fun `C-15 the computer answers but Nebrio isn't running - not that it's unreachable`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.g.refuse(); p.g.dropAll()
        k.w.until("offline", 200_000, 1_000) { k.w.reach(p.key) is Reachability.Offline }
        k.eventually("notice") { k.notice(NoticeCard.Kind.Offline) != null }
        val n = k.notice(NoticeCard.Kind.Offline)!!
        assertTrue(n.closer!!.lines.first(), n.closer!!.lines.first().contains("isn't running there"))
        assertFalse((n.closer!!.lines + n.title).joinToString().contains("reach"))
    }

    @Test fun `C-16 no signal - the phone says it is offline itself, with no countdown`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.w.network.set(NetworkState(NetworkSeen.Kind.None))
        k.eventually("notice") { k.notice(NoticeCard.Kind.Offline) != null }
        val n = k.notice(NoticeCard.Kind.Offline)!!
        assertEquals("Nothing was tried: there is no network to try it on.", n.closer!!.lines.first())
        assertNull(n.closer!!.countdown)
        k.w.network.set(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        k.eventually("back") { k.w.view(p.key).live }
    }

    @Test fun `C-20 removed on the server - the phone says it is no longer paired and offers pairing again or forgetting`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.s.removeDevice(p.s.devices.single().deviceId)
        k.eventually("whole screen") { k.app.home.picture.value.whole != null }
        val whole = k.app.home.picture.value.whole!!
        assertEquals(WordsHome.unpairedTitle("attic-box"), whole.title)
        assertEquals(listOf(NoticeAction.Does.PairAgain, NoticeAction.Does.Forget), whole.actions.map { it.does })
        assertFalse(k.notice(NoticeCard.Kind.Unpaired)!!.canPutAway)
    }

    @Test fun `a server too old, or newer than the app, says which to update and can't be put away`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.live.close(4320)
        k.eventually("versions") { k.notice(NoticeCard.Kind.VersionsApart) != null }
        val n = k.notice(NoticeCard.Kind.VersionsApart)!!
        assertTrue(n.urgent); assertFalse(n.canPutAway)
        assertTrue(n.title, n.title.contains("needs a newer app"))
        k.app.home.putAway(n.key)
        assertNotNull(k.notice(NoticeCard.Kind.VersionsApart))
    }

    private fun signInFine(snap: JsonObject) {
        val a = snap.a("agents").items.first() as JsonObject
        a["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr("Max"))
        a["health"] = jobj("readAt" to jnum(T0), "canReport" to jbool(true), "problems" to jnum(0))
        a["jobsBehind"] = jnum(0)
    }

    @Test fun `A-19 a calm notice gives the earliest date, put away, it stays away until its last day begins, then it warns in hours`() {
        val k = Kit().closing()
        val p = k.pair("Marlow", sessions = listOf("docs"), edit = ::signInFine)
        k.eventually("notice") { k.notice(NoticeCard.Kind.SignInEnding) != null }
        val n = k.notice(NoticeCard.Kind.SignInEnding)!!
        assertFalse(n.urgent)
        val earliest = 1797757200000L
        assertTrue(n.title, n.title.contains(WordsHome.day(earliest, k.parts.device.zone)))
        k.app.home.putAway(n.key)
        k.eventually("put away") { k.notice(NoticeCard.Kind.SignInEnding)?.away == true }
        // The clock goes on while the app's ticker is between publishing a moment and choosing its next wake-up.
        nebrio.testing.advanceAcrossStep(k.w.clock, k.ticker, Notices.DAY)
        k.never("back though nothing changed", 300) { k.notice(NoticeCard.Kind.SignInEnding)?.away == false }
        nebrio.testing.advanceAcrossStep(k.w.clock, k.ticker, earliest - k.w.clock.now() - Notices.DAY)
        // That it is back and what it says come from two pieces, which take in the new moment one after the other.
        k.eventually("back on its last day, in hours") { k.notice(NoticeCard.Kind.SignInEnding)?.let { it.urgent && !it.away && "hours" in it.title } == true }
    }

    @Test fun `A-51 a health notice put away stays at the foot of the list, from where it can be brought back, a new problem brings it back by itself`() {
        val k = Kit().closing()
        val p = k.pair("Fennel", sessions = listOf("docs"))
        k.eventually("health") { k.notice(NoticeCard.Kind.Health) != null }
        val n = k.notice(NoticeCard.Kind.Health)!!
        assertTrue(n.title.contains("Fennel"))
        k.app.home.putAway(n.key)
        k.eventually("bar") { k.notice(NoticeCard.Kind.Health)?.away == true }
        k.app.home.bringBack(n.key)
        k.eventually("back") { k.notice(NoticeCard.Kind.Health)?.away == false }
        k.app.home.putAway(n.key)
        k.eventually("away") { k.notice(NoticeCard.Kind.Health)?.away == true }
        k.app.nav.open(nebrio.model.device.LastScreen.Screen.Settings); k.app.nav.back(); k.advance(60_000)
        k.never("lost with the page or the time", 300) { k.notice(NoticeCard.Kind.Health)?.away != true }
        // Kept across a restart.
        val k2 = Kit(world = k.w.restart()).closing()
        k2.eventually("live") { k2.app.inputs.value.views.firstOrNull()?.live == true }
        k2.caughtUp()
        k2.never("back after restart") { k2.notice(NoticeCard.Kind.Health)?.away == false }
        // Next day a second file breaks: the notice is back.
        p.resnap { (it.a("agents").items.first() as JsonObject).o("health")["problems"] = jnum(2) }
        k2.eventually("two problems") { k2.notice(NoticeCard.Kind.Health)?.let { "2" in it.title && !it.away } == true }
    }

    @Test fun `a card put away comes back when its button is another one, or when it turns into a warning, and not with time`() {
        val gone = mapOf("s|health|2#OpenServerPage" to 1_000L)
        assertTrue(Notices.putAway("s|health|2#OpenServerPage", gone))
        assertFalse("another button", Notices.putAway("s|health|2#Trouble", gone))
        assertFalse("a warning now", Notices.putAway("s|health|2#OpenServerPage!", gone))
        assertFalse("another number", Notices.putAway("s|health|3#OpenServerPage", gone))
    }

    @Test fun `a computer that doesn't answer can be put away like any other notice, if it isn't the only one`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs")); k.pair("vestry-mac", sessions = listOf("ferry"))
        k.app.servers.choose(a.key); a.g.refuse(); a.live.drop()
        k.w.until("offline", 120_000, 1_000) { k.w.reach(a.key) is Reachability.Offline }
        k.eventually("line") { k.notice(NoticeCard.Kind.Offline)?.canPutAway == true }; val n = k.notice(NoticeCard.Kind.Offline)!!
        k.app.home.putAway(n.key); k.eventually("away") { k.notice(NoticeCard.Kind.Offline)?.away == true }
        k.app.home.bringBack(k.notice(NoticeCard.Kind.Offline)!!.key); k.eventually("the line again") { k.notice(NoticeCard.Kind.Offline)?.away == false }
    }

    @Test fun `A-54 an account trouble the app doesn't know shows the server's sentence and a way to check again`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.standing.set(p.key, AgentKind.ClaudeCode, TroubleCard("acct|claude_code|unknown|occ-9", "Claude Code has trouble, cause unknown", listOf("The account is in a state only a newer server knows: \"Under review\"."),
            listOf(TroubleAction("Refresh", TroubleAction.Does.TryAgain))))
        // The fixture's own cards (paid extra usage is an account card too) stay beside it: this one is found by its key.
        k.eventually("card") { k.notices().any { "|occ-9#" in it.key } }
        val n = k.notices().first { "|occ-9#" in it.key }
        assertEquals(NoticeCard.Kind.Account, n.kind)
        assertTrue(n.lines.single().contains("Under review"))
        assertEquals(NoticeAction.Does.Trouble, n.actions.single().does)
        assertEquals(TroubleAction.Does.TryAgain, n.actions.single().trouble?.does)
        k.app.home.act(n, n.actions.single())
        assertEquals(p.key to TroubleAction.Does.TryAgain, k.standing.acted.single().let { it.first to it.second.does })
        assertEquals("${p.key.value}|acct|claude_code|unknown|occ-9#TryAgain", n.key)
    }

    @Test fun `in the combined view notices show for every connected server, each naming it`() {
        val k = Kit().closing()
        k.pair("attic-box", sessions = listOf("docs"))
        k.pair("vestry-mac", sessions = listOf("docs"))
        k.app.servers.chooseAll()
        k.eventually("both") { k.notices().count { it.kind == NoticeCard.Kind.Health } == 2 }
        val titles = k.notices().filter { it.kind == NoticeCard.Kind.Health }.map { it.title }
        assertTrue(titles.any { it.contains("attic-box") } && titles.any { it.contains("vestry-mac") })
    }

    @Test fun `jobs on an older agent can be restarted all at once after asking`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.eventually("jobs") { k.notice(NoticeCard.Kind.JobsBehind) != null }
        val n = k.notice(NoticeCard.Kind.JobsBehind)!!
        assertTrue(n.lines.single().contains("interrupts what they do"))
        k.app.home.act(n, n.actions.single())
        k.eventually("asked first") { k.app.home.picture.value.confirming != null }
        assertTrue(p.s.requests.none { it.s("type") == "jobs.restart_behind" })
        k.app.home.confirm(true)
        k.eventually("sent") { p.s.done.any { it.s("type") == "jobs.restart_behind" } }
    }
}
