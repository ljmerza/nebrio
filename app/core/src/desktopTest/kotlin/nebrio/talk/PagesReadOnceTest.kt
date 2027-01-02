package nebrio.talk

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import nebrio.home.HomeDispatcher
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.platform.Ticker
import nebrio.testing.Fixtures
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.jnum
import nebrio.testing.a
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A page is read once when it is opened, not twice. The order that could break it: the page is opened at the very moment its watcher of the connection
 * takes its first value. The watcher sees the page open and never read, and reads it;
 * then the opening reads it as well. Here that
 * order is made every time: the session's screen runs on a dispatcher held until the page has been marked open.
 */
class PagesReadOnceTest : TalkBase() {

    private fun T.heldTalk(d: HomeDispatcher): Talk = Talk(setup.w.connections, Ticker(setup.w.clock, setup.w.scope), setup.w.files,
        CoroutineScope(SupervisorJob() + d), setup.w.parts.platform, where, notes, standing, marks, log)

    @Test fun `a page opened just as its watcher first sees the connection is read once, and once more after an MCP server is connected again`() {
        val t = T()
        val d = HomeDispatcher()
        val talk = t.heldTalk(d)
        try {
            d.hold()
            val sc = talk.session(t.key, SessionId(Choirbook))
            // The watchers wait on the held dispatcher. They run between the page being marked open and it being read.
            sc.toolServers.opening = { d.release(); t.eventually("the watchers have taken their first values") { d.idle } }
            sc.toolServers.open()
            t.eventually("shown") { sc.picture.value.toolServers.servers.size == 2 }
            never("read twice for one opening") { t.got("session.tool_servers").size > 1 }
            assertEquals(1, t.got("session.tool_servers").size)
            sc.toolServers.opening = null
            // Connected again: read once more, exactly.
            val before = t.s.answerOk
            t.s.answerOk = { r -> if ((r.members["type"] as? nebrio.model.wire.JsonString)?.value == "session.tool_servers")
                Fixtures.obj("session.tool_servers.answer").o("ok").copyDeep().also { o -> ((o.a("servers").items[1]) as JsonObject).members["state"] = jstr("connected") }
                else before(r) }
            sc.toolServers.reconnect("db")
            t.eventually("read again") { t.got("session.tool_servers").size == 2 && sc.picture.value.toolServers.servers[1].state == "Connected" }
            never("no third reading") { t.got("session.tool_servers").size > 2 }
        } finally { d.release(); talk.close() }
    }

    @Test fun `the same for every page - opened as the watcher starts, each is read once`() {
        for (page in SessionPage.entries) {
            val t = T()
            val d = HomeDispatcher()
            val talk = t.heldTalk(d)
            try {
                d.hold()
                val sc = talk.session(t.key, SessionId(Choirbook))
                val part = sc.part(page)
                part.opening = { d.release(); t.eventually("the watchers have run") { d.idle } }
                sc.show(page)
                val type = when (page) {
                    SessionPage.Rules -> "session.rules"; SessionPage.ToolServers -> "session.tool_servers"
                    SessionPage.Background -> "session.background_commands"; SessionPage.Refused -> "refused.list"
                }
                t.eventually("$page read") { t.got(type).isNotEmpty() && !sc.picture.value.let { p -> listOf(p.rules.status, p.toolServers.status, p.background.status, p.refused.status) }.any { it.waiting != null } }
                never("$page read twice") { t.got(type).size > 1 }
            } finally { d.release(); talk.close() }
        }
    }

    @Test fun `a page opened with the newest news isn't read again when its watcher hears that news late, but is for the next`() {
        val t = T()
        val d = HomeDispatcher()
        val talk = t.heldTalk(d)
        fun refused(n: Int) {
            t.live.event("session_changed~tool-calls") { it.o("session")["refusedCalls"] = jnum(n.toLong()) }
            t.eventually("$n refused") { t.setup.view.picture!!.sessions[SessionId(Choirbook)]!!.refusedCalls == n }
        }
        try {
            val sc = talk.session(t.key, SessionId(Choirbook))
            t.eventually("its watchers stand") { d.idle }
            d.hold()
            refused(3); sc.show(SessionPage.Refused)
            d.release()
            t.eventually("read") { t.got("refused.list").isNotEmpty() }
            never("read twice for one opening") { t.got("refused.list").size > 1 }
            refused(4); t.eventually("read for what is new") { t.got("refused.list").size == 2 }
        } finally { d.release(); talk.close() }
    }

    @Test fun `a page that is needed only from the news on is read, wherever among its watchers' first values that news comes`() {
        val t = T()
        fun waits(kinds: JsonObject?) {
            t.live.event("session_changed~tool-calls") { it.o("session")["awaited"] = kinds }
            t.eventually("the news") { (t.setup.view.picture!!.sessions[SessionId(Choirbook)]!!.awaited == null) == (kinds == null) }
        }
        val some = jobj("counted" to jarr(jobj("kind" to jstr("command"), "count" to jnum(1))), "alsoRuns" to jarr(), "ended" to jnum(0), "endedBadly" to jnum(0))
        var place = 0
        do {
            // The commands stand in the list of what is waited for, so their own page isn't read; then the server says no such list any more.
            waits(some)
            val d = HomeDispatcher()
            val talk = t.heldTalk(d)
            val before = t.got("session.background_commands").size
            val more = try {
                d.hold()
                val sc = talk.session(t.key, SessionId(Choirbook))
                sc.show(SessionPage.Background)
                val all = d.held().toList()
                d.runHeld(all.drop(place).toSet())
                waits(null)
                d.release()
                t.eventually("read, with the news after $place of ${all.size}") { t.got("session.background_commands").size == before + 1 }
                place < all.size
            } finally { d.release(); talk.close() }
            place++
        } while (more)
    }
}
