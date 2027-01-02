package nebrio.together

import nebrio.manage.Press
import nebrio.manage.SetupRow
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.setup.Level
import nebrio.model.updates.AppUpdate
import nebrio.platform.InstallEnd
import nebrio.platform.InstalledApp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What keeps everything current and in order: the agents and Copilot, their setup, the server's and the app's own updates, what is new. */
class UpkeepTest : Bed() {
    @Test fun `an agent is updated by a tap, its own updating is stopped, and the server keeps it current from then on`() {
        val h = host { h -> h.play("claude", obj("version" to "2.1.340", "update" to obj("to" to "2.1.342", "says" to "Updating to 2.1.342"))) }
        val p = phone(); val key = p.pair(h); val u = p.app.manage.agentUpdate(key, KeptCurrent.ClaudeCode)
        eventually("the version there", more = { "${u.picture.value}" }) { u.picture.value.installed.contains("2.1.340") && u.picture.value.canLook }
        h.order("newest", "newest" to obj("claude_code" to "2.1.342"))
        // Right after it was installed the server stands back: its own updater might be at it.
        h.later(11 * 60_000L)
        // The leap in time cuts the connection: a press that fell into it is said to be not known, and is pressed again.
        eventually("a newer one", 60, { "${u.picture.value}" }) { if (u.picture.value.canLook && u.picture.value.press !is Press.OnItsWay && u.picture.value.newer == null) { u.check(); Thread.sleep(500) }; u.picture.value.newer?.contains("2.1.342") == true && u.picture.value.canUpdate }
        u.start(); eventually("asked first") { u.picture.value.question != null }; u.yes()
        eventually("updated", 40, { "${u.picture.value}\n${h.log().takeLast(1200)}" }) { h.later(1_000); Thread.sleep(250); u.picture.value.installed.contains("2.1.342") }
        eventually("and written down", more = { "${u.picture.value}" }) { u.picture.value.history.firstOrNull()?.words?.contains("2.1.342") == true }
        // Its own updater: off by a yes to that line in its settings.
        eventually("a switch", more = { "${u.picture.value.upkeep}" }) { u.picture.value.upkeep?.switch != null }
        u.own(false)
        eventually("its own updating off", 30, { "${u.picture.value}" }) { u.picture.value.question?.let { u.yes() }; File(h.home, ".claude/settings.json").let { it.exists() && it.readText().contains("DISABLE_AUTOUPDATER") } }
        eventually("free again") { u.picture.value.upkeep?.press !is Press.OnItsWay }
        // The server's own switch: from then on it brings the next one by itself, once nobody works.
        u.keep(true)
        eventually("kept", 30, { "${u.picture.value}" }) { u.picture.value.question?.let { u.yes() }; u.picture.value.upkeep?.switch?.on == true }
        assertTrue("${p.owner.asked}", p.owner.asked.isNotEmpty())
        assertTrue("${u.picture.value.upkeep}", u.picture.value.upkeep!!.onBy!!.contains("Test phone"))
        h.play("claude", obj("version" to "2.1.342", "update" to obj("to" to "2.1.343")))
        h.order("newest", "newest" to obj("claude_code" to "2.1.343"))
        h.later(9 * 3_600_000L + 60_000)
        eventually("brought by itself", 60, { "${u.picture.value}\n${h.log().takeLast(1200)}" }) { h.later(31_000); Thread.sleep(500); u.picture.value.installed.contains("2.1.343") }
        eventually("how it came", more = { "${u.picture.value.history}" }) { u.picture.value.history.size == 2 }
        eventually("can be switched off") { u.picture.value.upkeep?.switch?.offer?.can == true }
        u.keep(false); eventually("not kept", 20, { "${u.picture.value}" }) { u.picture.value.upkeep?.switch?.on == false }
        u.close()
    }

    @Test fun `Copilot is shown beside the agents and brought up to date`() {
        val h = host(Computer(copilot = true)) { h -> h.play("copilot", obj("version" to "1.0.128", "newest" to "1.0.130", "update" to "works")) }
        val p = phone(); val key = p.pair(h); val u = p.app.manage.agentUpdate(key, KeptCurrent.Copilot)
        h.order("newest", "newest" to obj("copilot" to "1.0.130"))
        h.later(9 * 3_600_000L + 60_000)
        eventually("it, and the newest", 40, { "${u.picture.value} ${p.picture(key).companions}\n${h.log().takeLast(1200)}" }) { u.picture.value.installed.contains("1.0.128") && u.picture.value.newer?.contains("1.0.130") == true }
        assertTrue("it is no agent here", u.picture.value.only != null)
        eventually("can be updated") { u.picture.value.canUpdate }
        u.start(); eventually("asked first") { u.picture.value.question != null }; u.yes()
        eventually("updated", 40, { "${u.picture.value}" }) { h.later(1_000); Thread.sleep(250); u.picture.value.installed.contains("1.0.130") }
        u.close()
    }

    @Test fun `an agent's setup is read, changed after a yes, taken back, and its plugins are searched`() {
        val h = host { h ->
            h.project("shop", "a.txt" to "1", ".mcp.json" to """{"mcpServers":{"alpha":{"command":"alpha"}}}""")
            File(h.home, ".claude/skills/tidy").mkdirs(); File(h.home, ".claude/skills/tidy/SKILL.md").writeText("---\nname: tidy\ndescription: Tidies a folder.\n---\nTidy.\n")
            File(h.home, ".claude/settings.json").writeText("""{"theme":"dark","env":{"MY_TOKEN":"a-hidden-value"},"permissions":{"allow":["Bash(ls:*)"]}}""")
            val market = File(h.home, "market/.claude-plugin"); market.mkdirs()
            File(market, "marketplace.json").writeText("""{"name":"garden","plugins":[{"name":"weeder","description":"Finds what nobody uses."},{"name":"rake","description":"Tidies."}]}""")
            File(h.home, ".claude/plugins").mkdirs(); File(h.home, ".claude/plugins/known_marketplaces.json").writeText("""{"garden":{"source":{"source":"github","repo":"made-up/garden"},"installLocation":"${h.home}/market","lastUpdated":"2026-12-01T00:00:00Z"}}""")
        }
        val p = phone(); val key = p.pair(h); val s = p.app.manage.setup(key, AgentKind.ClaudeCode, "${h.projects}/shop")
        val settings = File(h.home, ".claude/settings.json")
        fun rows(of: SetupRow.Section) = s.picture.value.rows.filter { it.section == of }
        eventually("the page", 30, { "${s.picture.value}" }) { !s.picture.value.loading && s.picture.value.rows.isNotEmpty() }
        assertTrue("${rows(SetupRow.Section.Rules)}", rows(SetupRow.Section.Rules).any { it.value == "Bash(ls:*)" })
        assertTrue("a variable's value stays at the computer", rows(SetupRow.Section.Env).any { it.key == "MY_TOKEN" } && !s.picture.value.toString().contains("a-hidden-value"))
        assertTrue("${rows(SetupRow.Section.Skills)}", rows(SetupRow.Section.Skills).any { it.key == "tidy" })
        assertTrue("${rows(SetupRow.Section.ToolServers)}", rows(SetupRow.Section.ToolServers).any { it.key == "alpha" })
        fun settled() = eventually("done", 30, { "${s.picture.value.press} ${s.question.value}" }) { s.question.value?.let { s.yes() }; !s.picture.value.press.busy && s.question.value == null && !s.picture.value.loading }
        s.switchSkill("tidy", "off"); settled()
        eventually("the skill off", 20, { "${rows(SetupRow.Section.Skills)} ${s.picture.value.press}" }) { rows(SetupRow.Section.Skills).first { it.key == "tidy" }.handBack == "off" }
        s.change(Level.User, nebrio.model.setup.SetupChange.AddRule("allow", "Bash(cat:*)", false))
        eventually("asked first, since it would ask less from then on", 20, { "${s.picture.value.press}" }) { s.question.value != null }; settled()
        eventually("the rule in the file", more = { settings.readText() }) { settings.readText().contains("Bash(cat:*)") }
        s.showText(Level.User); eventually("the file as text", 20, { "${s.picture.value.press}" }) { s.picture.value.text != null }
        assertTrue(s.picture.value.text!!.text, s.picture.value.text!!.text.contains("dark") && !s.picture.value.text!!.text.contains("a-hidden-value"))
        eventually("can be undone", more = { "${s.picture.value.undo}" }) { s.picture.value.undo != null }
        s.undo(); settled()
        eventually("the rule gone, the rest as it was", more = { "${s.picture.value.press}\n${settings.readText()}" }) { !settings.readText().contains("Bash(cat:*)") && settings.readText().contains("a-hidden-value") }
        // Somebody at the computer changes it meanwhile: the page says so and reads again.
        settings.writeText(settings.readText().replace("dark", "light"))
        eventually("read again", 30, { "${s.picture.value.rows.filter { it.key.contains("theme") }}" }) { s.picture.value.rows.any { it.key == "theme" && it.value.toString().contains("light") } }
        s.findPlugins("nobody uses"); eventually("found", 20, { "${s.picture.value.plugins}" }) { s.picture.value.plugins?.found?.map { it.name } == listOf("weeder") }
        s.close()
    }

    @Test fun `the agent's own report is read, and what is new in the server`() {
        val h = host(Computer(releases = true)) { }
        h.order("publish", "version" to "1.0.0", "notes" to arr(obj("tag_name" to "v1.1.0", "published_at" to "2026-12-13T09:00:00Z", "body" to "- Isolated sessions are faster"), obj("tag_name" to "v1.0.0", "published_at" to "2026-11-13T09:00:00Z", "body" to "- First")))
        val p = phone(); val key = p.pair(h)
        val health = p.app.manage.health(key)
        eventually("the report", 40, { "${health.picture.value}" }) { !health.picture.value.reading && health.picture.value.facts.isNotEmpty() }
        assertTrue("never said to be without problems when that isn't known: ${health.picture.value}", health.picture.value.summary != null)
        val news = p.app.whatsNew(key, false)
        eventually("the news", 20, { "${news.picture.value}" }) { news.picture.value.notes.size == 1 && news.picture.value.toString().contains("faster") }
        health.close(); news.close()
    }

    @Test fun `the server brings itself up to date, the sessions run on, and the app takes the new app from it`() {
        val h = host(Computer(releases = true)) { h -> h.project("shop", "a.txt" to "1"); h.play("claude", play(turn("wait", say("At it."), obj("until" to "go"), say("Done over the update.")), turn(null, say("Hello.")))) }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "wait for it"); s.shows("under way") { says("At it.") }
        val servers = p.app.home.servers; servers.openPage(key)
        eventually("the switch", more = { "${servers.picture.value.page?.update}" }) { servers.picture.value.page?.update?.switch != null }
        h.order("publish", "version" to "1.1.0")
        // On from the start; off and on again looks at once, not only at its next hour.
        servers.update(key, false); eventually("off", 20) { servers.picture.value.page?.update?.switch?.on == false }
        servers.update(key, true)
        eventually("on", 20, { "${servers.picture.value}" }) { servers.picture.value.asking?.let { servers.answer(true) }; h.running.not() || servers.picture.value.page?.update?.switch?.on == true }
        h.startAsItEnds()
        p.connected(key)
        eventually("the new version runs, and which was before", 30, { "${p.picture(key).facts} ${servers.picture.value.page?.update}" }) { p.picture(key).facts.version == "1.1.0" && servers.picture.value.page?.update?.last?.contains("1.1.0") == true }
        assertTrue("still at work: ${p.card(s.sessionId.value)}", s.now.stop == null)
        h.open("go"); s.shows("the end of its turn", 40) { says("Done over the update.") }
        // The app in the same release: offered, fetched over the same connection, looked at, handed to the system.
        val up = p.app.manage.ownUpdate
        eventually("the app is offered", 60, { "${up.picture.value} ${p.picture(key).appOffer}\n${h.log().takeLast(1000)}" }) { up.picture.value.offer?.contains("1.1.0") == true && up.picture.value.canStart }
        // Android reads the file's own manifest; here it is looked into for the app's id and version.
        p.installer.inspectAs = { file ->
            val z = java.util.zip.ZipInputStream(file.inputStream()); val m = generateSequence { z.nextEntry }.first { it.name == "AndroidManifest.xml" }.let { z.readBytes() }.toString(Charsets.UTF_16LE)
            if (APP_ID in m && "1.1.0" in m) InstalledApp(APP_ID, 1_001_000, "1.1.0") else null
        }
        p.installer.answer.complete(InstallEnd.Installed)
        up.start()
        eventually("handed to the system", 40, { "${up.picture.value} ${p.story()}" }) { up.picture.value.stage is AppUpdate.Stage.Installed }
        assertEquals(1, p.installer.asked.size)
    }
}
