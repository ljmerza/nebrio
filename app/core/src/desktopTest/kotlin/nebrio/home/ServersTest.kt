package nebrio.home

import nebrio.model.connection.Scope
import nebrio.model.device.LastScreen
import nebrio.testing.Base
import nebrio.testing.Gate
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.o
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServersTest : Base() {
    private fun Kit.pic() = app.servers.picture.value

    @Test fun `the chooser lists every server with its state and needs, offers all together and adding another, holding steps in pairing order`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook", "ferry"))
        val b = k.pair("vestry-mac", sessions = listOf("docs"))
        k.pair("garage-pi", sessions = listOf("spokes"))
        k.eventually("rows") { k.pic().chooser.rows.size == 3 }
        val rows = k.pic().chooser.rows
        assertEquals(listOf("attic-box", "vestry-mac", "garage-pi"), rows.map { it.name })
        assertEquals(2, rows[0].needCount)
        assertEquals("Connected", rows[0].state)
        assertEquals(WordsServers.allTogether, k.pic().chooser.all)
        assertEquals(WordsServers.addAnother, k.pic().chooser.addAnother)
        k.app.servers.choose(a.key)
        k.app.servers.stepToNext()
        k.eventually("vestry") { (k.app.store.value.arrangement!!.scope as? Scope.OneServer)?.key == b.key }
        k.app.servers.stepToNext(); k.app.servers.stepToNext()
        k.eventually("round to attic") { (k.app.store.value.arrangement!!.scope as? Scope.OneServer)?.key == a.key }
    }

    @Test fun `an offline server's count is marked as from when it was last heard`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook"))
        k.pair("vestry-mac", sessions = listOf("docs"))
        a.g.refuse(); a.live.drop()
        k.eventually("old") { k.pic().chooser.rows.first { it.server == a.key }.old }
        assertEquals(WordsServers.needsCount(1, true), k.pic().chooser.rows.first { it.server == a.key }.needs)
    }

    @Test fun `a server's page says how it is reached, what's wrong, battery, update and devices`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs")) { snap ->
            snap.o("server")["machine"] = jstr("mac")
            snap.o("server")["battery"] = jobj("kind" to jstr("reading"), "percent" to nebrio.testing.jnum(16), "power" to jstr("on_battery"), "enoughForMinutes" to nebrio.testing.jnum(35), "readAt" to nebrio.testing.jnum(T0))
        }
        k.app.servers.openPage(p.key)
        k.eventually("page") { k.pic().page != null }
        val page = k.pic().page!!
        assertEquals("attic-box", page.name)
        assertTrue(page.reached!!, page.reached!!.startsWith("Directly, at 127.0.0.1:"))
        assertTrue(page.battery!!, page.battery!!.contains("16%") && page.battery!!.contains("getting low") && page.battery!!.contains("some 35 min left"))
        assertTrue(page.problems.isNotEmpty())  // health and jobs behind
        assertEquals(true, page.update!!.switch!!.on)
        assertTrue(page.update!!.switch!!.can)
        assertTrue(page.update!!.last!!.contains("0.9.2") && page.update!!.last!!.contains("1.0.0"))
        assertEquals(3, page.devices.size)
        assertTrue(page.devices.first().thisDevice)
        assertEquals(WordsServers.removeOnServer, page.devicesNote)
        assertNull(page.basic)
        assertEquals(LastScreen.Screen.ServerPage(p.key), k.app.nav.now.value)
    }

    @Test fun `C-40 turning the update switch sends it to that server only, it is offered only while connected`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.servers.openPage(p.key)
        k.eventually("page") { k.pic().page?.update?.switch != null }
        k.app.servers.update(p.key, false)
        k.eventually("sent") { p.s.done.any { it.s("type") == "settings.change" && it.s("setting") == "self_update" } }
        assertEquals(false, (p.s.done.first { it.s("type") == "settings.change" }.members["on"] as nebrio.model.wire.JsonBool).value)
        // CS-62: not connected: the switch can't move and nothing is sent.
        p.g.refuse(); p.live.drop()
        k.eventually("can't") { k.pic().page?.update?.switch?.can == false }
        val before = p.s.requests.size
        k.app.servers.update(p.key, true)
        k.never("sent", 200) { p.s.requests.size > before }
        assertEquals(WordsServers.switchNeedsConnection, k.pic().page!!.update!!.switch!!.why)
        assertNotNull(k.pic().page!!.basic)
    }

    @Test fun `C-42 a server in a container explains how to update instead`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs")) { snap ->
            snap.o("serverUpdate")["switch"] = jobj("available" to jbool(false), "why" to jstr("container"), "howToUpdate" to jstr("Rebuild the container from the new image."))
        }
        k.app.servers.openPage(p.key)
        k.eventually("page") { k.pic().page?.update != null }
        val u = k.pic().page!!.update!!
        assertNull(u.switch)
        assertTrue(u.cant!!, u.cant!!.contains("container") && u.cant!!.contains("Rebuild"))
    }

    @Test fun `C-41 the page shows a failed update's reason and next try`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.live.event("server_update_changed~failed")
        k.app.servers.openPage(p.key)
        k.eventually("failure") { k.pic().page?.update?.failure != null }
        assertTrue(k.pic().page!!.update!!.failure!!.contains("1.1.0"))
    }

    @Test fun `C-47 CS-56 the copied log tells the story with the server's local address and nothing to connect with`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        repeat(3) {
            p.live.drop()
            k.w.until("back", 120_000, 1_000) { k.w.view(p.key).live && p.s.lives.count { it.open } >= 1 }
        }
        k.app.servers.openLog(p.key)
        k.eventually("groups") { (k.pic().log?.stretches?.size ?: 0) >= 3 }
        val log = k.pic().log!!
        assertTrue(log.stretches.toString(), log.stretches.first().let { it.connected && it.time.startsWith("since ") })
        assertEquals("one after the other, by turns", log.stretches.indices.map { it % 2 == 0 }, log.stretches.map { it.connected })
        assertTrue(log.stretches.all { s -> s.why.isNotBlank() && s.lines.isNotEmpty() && s.lines.all { it.at.isNotBlank() } })
        val text = k.app.servers.copyLog()
        assertTrue(text.contains("127.0.0.1"))
        assertTrue(text.contains("1.0.0"))
        val key = p.s.devices.single().key
        assertFalse(text.contains(key))
        assertFalse(text.contains(p.s.code))
        k.eventually("copied") { k.pic().log!!.copied }
    }

    @Test fun `clearing the log asks first`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("docs"))
        k.app.servers.openLog(null)
        k.eventually("log") { k.pic().log?.stretches?.isNotEmpty() == true }
        k.app.servers.clearLog()
        k.eventually("asked") { k.pic().asking?.says == WordsServers.clearAsk }
        k.app.servers.answer(false)
        assertTrue(k.w.connections.log.entries.value.isNotEmpty())
        k.app.servers.clearLog()
        k.app.servers.answer(true)
        k.eventually("cleared") { k.w.connections.log.entries.value.isEmpty() }
        k.eventually("empty words") { k.pic().log?.empty == WordsServers.logEmpty }
    }

    @Test fun `on one computer's log, copying and emptying keep to that computer`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs")); val b = k.pair("garage-pi", sessions = listOf("spokes"))
        fun of(p: Paired) = k.w.connections.log.entries.value.filter { it.server == p.key }
        k.app.servers.openLog(a.key)
        k.eventually("log of one") { k.pic().log?.let { it.server == a.key && it.stretches.isNotEmpty() } == true }
        val text = k.app.servers.copyLog()
        assertTrue(text, text.contains("attic-box") && !text.contains("garage-pi"))
        k.app.servers.clearLog()
        k.eventually("asked for that one") { k.pic().asking?.says == WordsServers.clearAskOf("attic-box") }
        k.app.servers.answer(true)
        k.eventually("its own gone") { of(a).isEmpty() }
        assertTrue("the other's stay", of(b).isNotEmpty())
    }

    @Test fun `forgetting is confirmed, a reachable server is told and another takes its place, everything kept for it goes`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook"))
        val b = k.pair("vestry-mac", sessions = listOf("docs"))
        k.app.servers.choose(a.key)
        k.eventually("posted") { k.app.alerts.notifications.value.any { it.server == a.key } }
        k.app.servers.confirmForget(a.key)
        k.eventually("asked") { k.pic().asking?.yes == WordsServers.forgetYes }
        assertTrue(k.pic().asking!!.says.contains("attic-box"))
        k.app.servers.answer(true)
        k.eventually("gone") { k.w.connections.server(a.key) == null }
        k.eventually("told note") { k.app.notes.now.value?.words == WordsServers.forgotTold("attic-box") }
        assertTrue(a.s.done.any { it.s("type") == "server.forget_me" })
        k.eventually("other on screen") { (k.app.store.value.arrangement!!.scope as? Scope.OneServer)?.key == b.key }
        assertTrue(k.app.alerts.notifications.value.none { it.server == a.key })
        assertTrue(k.app.store.value.seen.keys.none { it == a.key })
        assertTrue(k.app.store.value.announced.asks.keys.none { it == a.key })
    }

    @Test fun `forgetting an unreachable server forgets it here and says it still lists this phone, the last one returns to the welcome`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.g.mode = Gate.Mode.Silent; p.g.frozen = true
        p.live.drop()
        k.w.until("not live", 120_000, 1_000) { !k.w.view(p.key).live }
        k.app.servers.confirmForget(p.key)
        k.app.servers.answer(true)
        k.w.until("forgotten", 60_000, 1_000) { k.w.connections.server(p.key) == null }
        k.eventually("note") { k.app.notes.now.value?.words == WordsServers.forgotStillListed("attic-box") }
        k.eventually("welcome") { k.app.welcome.picture.value.showing is WelcomePicture.Showing.FirstMeeting }
        assertTrue(k.app.home.picture.value.nothingPaired)
    }

    @Test fun `the server's own debug log is switched from its page, never read`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.servers.openPage(p.key)
        k.eventually("section") { k.pic().page?.serverLog != null }
        assertEquals(WordsServers.serverLogNote, k.pic().page!!.serverLog!!.note)
        k.app.servers.serverLog(p.key, true)
        k.eventually("sent") { p.s.done.any { it.s("type") == "server_log.switch" } }
    }
}
