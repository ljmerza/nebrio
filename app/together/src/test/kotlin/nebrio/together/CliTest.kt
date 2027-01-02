package nebrio.together

import nebrio.isolated.IsolatedSettings
import nebrio.model.connection.PairingAttempt
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The owner's own commands beside the app: what one does the other shows, and what they print for scripts is the contract's. */
class CliTest : Bed() {
    private fun Host.Ran.json(): JSONObject = JSONObject(out.trim().lines().first())
    private fun IsolatedSettings.until(what: String, cond: nebrio.isolated.IsolatedSettingsPicture.() -> Boolean) = eventually(what, 30, { "${picture.value}" }) { picture.value.question?.let { yes() }; picture.value.cond() }

    @Test fun `a computer with an older Nebrio is looked at, set up and looked after by the doctor, and the app pairs with it`() {
        val h = host()
        assertEquals(0, h.order("installLook")!!.getInt("code"))
        val o = h.order("newComputer")!!
        assertEquals(o.toString(), 0, o.getJSONObject("setup").getInt("code"))
        assertTrue("$o", o.getJSONObject("doctor").getBoolean("serverRunning"))
        assertTrue(o.getString("link"), o.getString("link").startsWith("https:") || o.getString("link").startsWith("nebrio:"))
        val p = phone()
        val st = p.offer(o.getString("link"))
        assertTrue("$st\n${p.story()}", st is PairingAttempt.Stage.Paired)
        p.app.home.welcome.close(); p.connected((st as PairingAttempt.Stage.Paired).server)
    }

    @Test fun `accounts, and a script's piece of work under its session`() {
        val h = host { h -> h.project("shop"); h.play("claude", play(turn(null, say("Fine.")))) }
        val p = phone(); val key = p.pair(h)
        val a = h.cli("accounts", "--json"); assertEquals(a.err, 0, a.code)
        val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("an answer") { says("Fine.") }
        val refused = h.cli("work", "begin", "Backup of the photos", "--json"); assertEquals("no session in the owner's own shell", 77, refused.code)
        val w = h.cli("work", "begin", "Backup of the photos", "--json", below = s.sessionId.value); assertEquals(w.out + w.err, 0, w.code)
        s.background.open()
        fun things() = s.now.awaited?.sections.orEmpty().flatMap { it.rows }
        eventually("it is shown under the session", 30, { "${w.out} ${s.now.awaited}" }) { things().any { it.name.text.contains("Backup of the photos") } }
        val id = w.json().getString("workId")
        assertEquals(0, h.cli("work", "say", id, "Half of them", "--done", "5", "--of", "10", below = s.sessionId.value).code)
        eventually("how far it is", 30, { "${s.now.awaited}" }) { things().any { it.toString().contains("Half of them") } }
        assertEquals(0, h.cli("work", "end", id, below = s.sessionId.value).code)
        eventually("nothing is waited for", 30, { "${s.now.awaited}" }) { s.now.awaited?.sentence == null }
    }

    @Test fun `isolated sessions from the command line stand in the app, with their line, their choices and what is refused`() {
        val h = host(Computer(docker = true)) { h -> h.project("shop", "a.txt" to "1"); h.project("office", "a.txt" to "1") }
        val p = phone(); val key = p.pair(h)
        val off = h.cli("sealed", "Look around", "--json", cwd = File(h.projects, "shop")); assertEquals(off.out + off.err, 69, off.code)
        h.turnIsolationOn(p, key)
        val o = p.app.isolatedSettings(key); o.until("settings") { limit?.offer?.can == true }; o.limit(1); o.until("the limit is one") { limit!!.choices.first { it.chosen }.value == 1 }; o.close()
        h.order("cliBegin", "as" to "first", "args" to arr("sealed", "Look around", "--json"), "cwd" to "${h.projects}/shop")
        eventually("it runs, and is in the app", 60, { "${h.order("cliSaid", "as" to "first")}" }) { p.picture(key).sessions.values.any { it.name.text.contains("Look around") && it.sealed != null } }
        val first = p.picture(key).sessions.values.first { it.name.text.contains("Look around") }
        eventually("who started it", 20, { "${p.session(key, first.id)}" }) { p.session(key, first.id)!!.startedBy.toString().contains("Computer") }
        val busy = h.cli("sealed", "Another one", "--json", cwd = File(h.projects, "office")); assertEquals(busy.out + busy.err, 75, busy.code)
        h.order("cliBegin", "as" to "second", "args" to arr("sealed", "Count them", "--wait", "--json"), "cwd" to "${h.projects}/office")
        eventually("it waits", 30, { "${h.order("cliSaid", "as" to "second")}" }) { p.picture(key).sealedLine!!.waiting.size == 1 }
        val line = h.cli("sealed", "line", "--json"); assertEquals(line.err, 0, line.code)
        val choices = h.cli("sealed", "choices", "--json"); assertEquals(choices.err, 0, choices.code)
        val s = p.app.session(key, first.id); s.shows("its first turn done", 40) { says("Seen to: ") }
        val told = h.cli("sealed", "tell", first.id.value, "And once more"); assertEquals(told.out + told.err, 0, told.code)
        s.shows("what it was told", 40) { says("Seen to: And once more") }
        assertEquals(0, h.cli("sealed", "stop", first.id.value).code)
        eventually("the next one's turn", 60, { "${h.order("cliSaid", "as" to "second")}\n${p.picture(key).sealedLine}" }) { p.picture(key).sealedLine!!.waiting.isEmpty() && p.picture(key).sessions.values.any { it.name.text.contains("Count") } }
        eventually("the first command's end", 30) { !h.order("cliSaid", "as" to "first")!!.isNull("code") }
        val second = p.picture(key).sessions.values.first { it.name.text.contains("Count") }
        assertEquals(0, h.cli("sealed", "stop", second.id.value).code)
        eventually("the second command's end", 30, { "${h.order("cliSaid", "as" to "second")}" }) { !h.order("cliSaid", "as" to "second")!!.isNull("code") }
        assertTrue(line.out, line.json().getJSONObject("line").getJSONArray("waiting").length() == 1)
    }
}
