package nebrio.app

import nebrio.manage.WordsFont
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.device.WordFont
import nebrio.model.setup.Level
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The choice of a font (T-14.1), what an account's setup says, and the words beside the pictures. */
class FontAndImagesTest : Base() {
    private fun bed(vararg without: String, world: World? = null, edit: (JsonObject) -> Unit = {}) = (if (world == null) Bed(edit = { everything(*without)(it); edit(it) }) else Bed(world = world, edit = { everything(*without)(it); edit(it) })).closing()

    // ---- fonts

    @Test fun `T-14·1 three fonts by their full names, the first one first, and what was kept reads`() {
        val b = bed(); val p = b.app.personalChoices().picture.value; assertEquals(listOf("Plus Jakarta Sans", "Atkinson Hyperlegible Next", "Noto Sans"), p.fonts.map { it.label }); assertEquals(WordsFont.Jakarta, p.fonts.single { it.chosen }.value); assertTrue(p.fontSample.isNotBlank())
        assertEquals(listOf(WordFont.PlusJakartaSans, WordFont.PlusJakartaSans, WordFont.PlusJakartaSans, WordFont.NotoSans, WordFont.AtkinsonHyperlegibleNext), listOf(null, "serif", "comic", "noto_sans", "atkinson_hyperlegible_next").map(WordFont::of))
    }

    @Test fun `T-14·1 a font only a newer server knows reads as the first one, everything else kept stays, and the file is written with the next choice only`() {
        val name = "manage-choices.json"; val w = World(app = nebrio.manage.testing.installedBefore()); val first = Bed(world = w).closing(); first.app.personalChoices().textSize(nebrio.manage.TextSize.Large); first.app.personalChoices().font(WordsFont.Noto)
        val kept = { String(w.files.read(name)!!) }; assertTrue("Noto" in kept()); w.files.write(name, kept().replace("\"Noto\"", "\"Serif\"").toByteArray()); val before = kept(); assertTrue("Serif" in before)
        first.restart(); assertEquals(WordsFont.Jakarta, first.app.personal.value.font); assertEquals(nebrio.manage.TextSize.Large, first.app.personal.value.textSize); assertEquals(WordsFont.Jakarta, first.app.personalChoices().picture.value.fonts.single { it.chosen }.value)
        assertEquals(before, kept(), "written over by reading alone"); assertTrue(w.files.list().none { "damaged" in it }); assertTrue(first.said.isEmpty(), "${first.said}")
        first.app.personalChoices().font(WordsFont.Atkinson); assertTrue("Atkinson" in kept() && "Serif" !in kept()); first.restart(); assertEquals(WordsFont.Atkinson, first.app.personal.value.font)
    }

    // ---- the setup

    @Test fun `a setup says whose it is, what follows the usual folder, and lists every marketplace with where it comes from`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~added-account") }; val s = b.app.manage.setup(b.key, AgentKind.ClaudeCode).closing(); b.until("read") { s.picture.value.rows.isNotEmpty() }
        assertTrue("“Work”" in s.picture.value.ofAccount!!); assertTrue("always the same as there" in s.picture.value.follows!!); val m = s.picture.value.second!!.marketplaces; assertEquals(listOf("choirbook-tools", "empty-so-far"), m.map { it.name })
        assertEquals("github.com/choirbook/plugins", m[0].source!!.text); assertNotNull(m[0].updated); assertNull(m[1].source); assertNull(m[1].updated)
        val c = bed(); c.answer("setup.read") { c.ok("setup.read.answer") }; val t = c.app.manage.setup(c.key, AgentKind.ClaudeCode).closing(); c.until("read") { t.picture.value.rows.isNotEmpty() }; assertNull(t.picture.value.ofAccount); assertNull(t.picture.value.follows)
    }

    @Test fun `a switch is written as the agent writes it there, and an older server's as one and nought`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~added-account").also { o -> o.a("files").items.forEach { (it as JsonObject)["state"] = jstr("ok") } } }; b.answer("setup.change") { b.ok("setup.change.answer") }; val s = b.app.manage.setup(b.key, AgentKind.ClaudeCode).closing(); b.until("read") { s.picture.value.rows.isNotEmpty() }
        val sent = { b.requestsOf("setup.change").map { it.o("change") } }
        s.switchEnv("CLAUDE_CODE_DISABLE_TERMINAL_TITLE", Level.User, true); s.switchEnv("ANTHROPIC_AUTH_TOKEN", Level.User, false); s.switchEnv("NOT_A_SWITCH", Level.User, true); never("nothing to change") { sent().isNotEmpty() }
        s.switchEnv("CLAUDE_CODE_DISABLE_TERMINAL_TITLE", Level.User, false); b.until("sent") { sent().size == 1 }; assertEquals("", sent()[0].s("value")); b.until("over") { !s.picture.value.press.busy }
        s.switchEnv("DISABLE_TELEMETRY", Level.Project, false); b.until("sent") { sent().size == 2 }; assertEquals("0", sent()[1].s("value"))
    }

    // ---- the words beside the pictures

    @Test fun `every part of the form has a heading of its own, and no word beside a picture has an older name or calls a desktop a phone`() {
        val f = nebrio.isolated.FormField.entries.filter { it != nebrio.isolated.FormField.Other }.map { nebrio.words.WordsScreens.Isolated.field(it) }
        assertTrue(f.all { !it.isNullOrBlank() }); assertEquals(f.size, f.toSet().size)
        val D = nebrio.words.WordsScreens.Device; assertTrue("phone" !in D.title(true) + D.says(true) && "phone" in D.title(false))
        val all = listOf(nebrio.words.WordsScreens.Speaking, nebrio.words.WordsScreens.Isolated, nebrio.isolated.WordsIsolated, nebrio.isolated.WordsIsolatedSettings, nebrio.isolated.WordsOwnQuestions, D, nebrio.words.WordsScreens.Sessions).flatMap { o -> o.javaClass.declaredFields.filter { it.type == String::class.java }.map { it.isAccessible = true; it.get(o) as String } } + f.map { it!! } - nebrio.isolated.WordsIsolated.ownerCannot /* said only where there is no screen lock: on a phone */
        assertTrue(all.size > 45, "${all.size}"); for (w in all) assertFalse(Regex("Sealed|\\bphone\\b", RegexOption.IGNORE_CASE).containsMatchIn(w), w)
    }
}
