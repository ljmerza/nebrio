package nebrio.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.BandPart
import nebrio.manage.WordsChoices
import nebrio.manage.WordsFont
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.screens.talk.ChatTags
import nebrio.screens.talk.DetailsTags
import nebrio.screens.talk.memoryBrief
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.talk.SessionPart
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import org.junit.After
import org.junit.Test

/**
 * The fonts, the bars, the details' parts and a computer's own settings as they are drawn. The real app over the made-up
 * server, at the widths and text sizes named, with what is drawn (its place, its font, its words) read back.
 */
@OptIn(ExperimentalTestApi::class)
class FontsAndDetailsTest {
    private var kit = Kit()
    @After fun close() = kit.close()

    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private val garden = SessionId("99c0ffee-garden")
    private val reports = SessionId("0d9e8f7a-reports")
    private val ferry = SessionId("c91d4b77-ferry")

    private fun drawn(w: Float = 360f, h: Float = 900f, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, h), Density(1f)) {
            setContent { Drawn(kit) }
            kit.app.home.alerts.dismissBanner()
            block()
        }

    /** Brings a node into sight the way a person scrolls to it, where it is in something that scrolls. */
    private fun SemanticsNodeInteraction.inSight() = also { n -> runCatching { n.performScrollTo() } }
    /** Scrolls every lazy list on screen to the node that matches [m] (a lazy list composes only what is near). */
    private fun SkikoComposeUiTest.reach(m: SemanticsMatcher) {
        if (onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()) return
        val lists = onAllNodes(hasScrollToIndexAction(), useUnmergedTree = true)
        for (i in lists.fetchSemanticsNodes().indices) runCatching { lists[i].performScrollToNode(m) }
    }
    private fun SkikoComposeUiTest.press(words: String) {
        reach(hasText(words) or hasContentDescription(words))
        onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].inSight().performClick()
    }
    private fun SkikoComposeUiTest.pressIn(tag: String, words: String) {
        val m = (hasText(words) or hasContentDescription(words)) and hasAnyAncestor(hasTestTag(tag))
        reach(hasTestTag(tag)); reach(m)
        onAllNodes(m, useUnmergedTree = true)[0].inSight().performClick()
    }
    private fun SkikoComposeUiTest.clickTag(tag: String) { reach(hasTestTag(tag)); onAllNodes(hasTestTag(tag), useUnmergedTree = true)[0].inSight().performClick() }
    private fun SkikoComposeUiTest.seeTag(tag: String): Boolean { reach(hasTestTag(tag)); return tagged(tag) }
    private fun SkikoComposeUiTest.rectOfTag(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
    private fun SkikoComposeUiTest.rectOf(words: String, substring: Boolean = false) = onAllNodes(hasText(words, substring = substring), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
    /** A card is heard whole (its words are its description): its rect, which grows with its words. */
    private fun SkikoComposeUiTest.cardRect(title: String) = onAllNodes(hasContentDescription(title, substring = true)).fetchSemanticsNodes()[0].rect()
    /** The font the words [words] are laid out in now. */
    private fun SkikoComposeUiTest.fontOf(words: String): Any? {
        val results = mutableListOf<TextLayoutResult>()
        onAllNodes(hasText(words), useUnmergedTree = true).fetchSemanticsNodes()[0].config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        return results.firstOrNull()?.layoutInput?.style?.fontFamily
    }
    private fun SkikoComposeUiTest.keys(k: Key, ctrl: Boolean = false, shift: Boolean = false, alt: Boolean = false, tag: String = "whole-app") =
        onAllNodes(hasTestTag(tag), useUnmergedTree = true)[0].performKeyInput {
            if (ctrl) keyDown(Key.CtrlLeft); if (shift) keyDown(Key.ShiftLeft); if (alt) keyDown(Key.AltLeft)
            pressKey(k)
            if (alt) keyUp(Key.AltLeft); if (shift) keyUp(Key.ShiftLeft); if (ctrl) keyUp(Key.CtrlLeft)
        }
    private fun SkikoComposeUiTest.field(tag: String) = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
    private fun SkikoComposeUiTest.fieldText(tag: String): String =
        field(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text ?: ""
    private val p get() = kit.app.home.home.picture.value
    private fun sent(s: FakeServer) = s.requests.filter { it.s("type") == "message.send" }
    private fun requestsOf(s: FakeServer, type: String) = s.requests.filter { it.s("type") == type }

    /** Answers [type] with what [ok] gives, as the core's own tests do. */
    private fun answer(s: FakeServer, type: String, ok: (JsonObject) -> JsonObject?) {
        val before = s.answerOk
        s.answerOk = { req -> if (req.s("type") == type) ok(req) else before(req) }
    }
    private fun ok(name: String): JsonObject = Fixtures.obj(name).members["ok"] as JsonObject

    private fun SkikoComposeUiTest.openChoices() {
        kit.app.home.nav.open(LastScreen.Screen.Settings)
        waitFor("settings") { has(WordsChoices.title) }
        press(WordsChoices.title)
        waitFor("the choices page") { tagged("choices:size") }
    }

    private fun SkikoComposeUiTest.openSession(key: nebrio.model.common.ServerKey, id: SessionId) {
        kit.app.home.nav.open(LastScreen.Screen.Session(key, id))
        waitFor("session ${id.value}") { tagged("session:" + id.value) }
    }

    /** The details of the session on screen: beside it when there is room, else opened from the band. */
    private fun SkikoComposeUiTest.details() {
        if (!tagged(DetailsTags.parts)) clickTag(nebrio.screens.talk.SessionTags.band)
        waitFor("details") { tagged(DetailsTags.parts) }
    }

    private fun SkikoComposeUiTest.part(part: SessionPart) {
        details()
        pressIn(DetailsTags.parts, WordsTalkFrame.partShort(part))
    }

    // ---- the settings a computer has

    @Test fun `on a computer the tray, what closing does and starting with the computer, each pressed`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        kit.w.device.launcher = true
        kit.pair(edit = Kit::calm)
        drawn(1100f, 1000f) {
            kit.app.home.nav.open(LastScreen.Screen.Settings)
            waitFor("the computer's part") { seeTag(nebrio.screens.manage.SettingsTags.computer) }
            assertTrue(has(nebrio.manage.WordsManageFrame.prefStayDesktop), "in the computer's words")
            assertFalse(has(nebrio.manage.WordsManageFrame.prefStay), "not the phone's")
            waitFor("what closing does") { has(nebrio.home.WordsAlerts.closingKeepsRunning) || has(nebrio.home.WordsAlerts.closingEndsAlerts) }
            val before = has(nebrio.home.WordsAlerts.closingKeepsRunning)
            press(nebrio.manage.WordsManageFrame.prefStayDesktop)
            waitFor("closing says the other") { has(nebrio.home.WordsAlerts.closingKeepsRunning) != before }
            press(nebrio.home.WordsAlerts.startWithComputer)
            waitFor("starts with the computer") { kit.w.device.starts }
            kit.w.device.launcherTakes = false
            press(nebrio.home.WordsAlerts.startWithComputer)
            waitFor("why it wasn't taken") { has(nebrio.manage.WordsUpkeep.startWithComputerDidntTake) }
            assertTrue(kit.w.device.starts)
        }
    }

    @Test fun `without a tray or a launcher neither is offered, and a phone keeps its own words`() {
        kit.close(); kit = Kit(desktop = true, tray = false, pointing = atlas.Pointing.Pointer)
        kit.pair(edit = Kit::calm)
        drawn(1100f, 1000f) {
            kit.app.home.nav.open(LastScreen.Screen.Settings)
            waitFor("closing without a tray") { has(nebrio.home.WordsAlerts.closing(false, false)) }
            assertFalse(has(nebrio.manage.WordsManageFrame.prefStayDesktop))
            assertFalse(has(nebrio.home.WordsAlerts.startWithComputer))
        }
        kit.close(); kit = Kit()
        kit.pair(edit = Kit::calm)
        drawn(h = 1600f) {
            kit.app.home.nav.open(LastScreen.Screen.Settings)
            waitFor("the phone's stay") { reach(hasText(nebrio.manage.WordsManageFrame.prefStay)); has(nebrio.manage.WordsManageFrame.prefStay) }
            assertFalse(tagged(nebrio.screens.manage.SettingsTags.computer))
            assertFalse(has(nebrio.home.WordsAlerts.startWithComputer))
        }
    }

    // ---- the choices page: each group says what it is for

    @Test fun `each group of the choices page has its words above it`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        kit.pair(edit = Kit::calm)
        drawn(1100f, 1400f) {
            openChoices()
            for ((tag, words) in listOf("choices:size" to nebrio.manage.WordsChoices.headingTextSize, "choices:font" to nebrio.manage.WordsChoices.headingFont,
                "choices:enter" to nebrio.manage.WordsChoices.headingEnter, "choices:band" to nebrio.manage.WordsChoices.headingBand,
                "choices:desktop" to nebrio.manage.WordsChoices.headingDesktop)) {
                reach(hasTestTag(tag)); reach(hasText(words))
                waitFor("$words above $tag") { has(words) && tagged(tag) }
                val head = rectOf(words); val group = rectOfTag(tag)
                assertTrue(head.bottom <= group.top + 1f || (head.top >= group.top - 1f && head.bottom <= group.top + head.height * 2.5f),
                    "$words stands above $tag: $head against $group")
            }
            // The desktop's presses say once what they do, with their keys beside them.
            for (s in listOf(WordsChoices.larger, WordsChoices.smaller, WordsChoices.ownSize) + WordsChoices.shortcuts(true).drop(3).map { it.does })
                assertEquals(1, onAllNodes(hasText(s), useUnmergedTree = true).fetchSemanticsNodes().size, "$s said once")
        }
    }
    // ---- Home's line of keys

    @Test fun `Home's keys and the server's are one line of one height, its name cut before anything wraps`() {
        val long = "build-machine-in-the-basement-under-the-stairs"
        for ((pointing, w) in listOf(atlas.Pointing.Touch to 320f, atlas.Pointing.Touch to 360f, atlas.Pointing.Touch to 600f, atlas.Pointing.Pointer to 1100f, atlas.Pointing.Pointer to 1600f))
            for (scale in listOf(1f, 2f)) {
                kit.close(); kit = Kit(desktop = pointing == atlas.Pointing.Pointer, pointing = pointing)
                kit.pair(name = long, edit = Kit::calm)
                runSkikoComposeUiTest(Size(w, 800f), Density(1f)) {
                    setContent { Drawn(kit, fontScale = scale) }
                    kit.app.home.alerts.dismissBanner()
                    val at = "${w.toInt()}dp ${pointing.name} ${(scale * 100).toInt()}%"
                    waitFor("the bar at $at") { tagged("home-computer") && has(WordsHomeFrame.whatIsLeft) }
                    val keys = listOf(WordsHomeFrame.whatIsLeft, WordsHomeFrame.filterTitle, WordsHomeFrame.iconOrder, WordsHomeFrame.iconSearch, WordsHome.newSession)
                        .map { onAllNodes(hasContentDescription(it), useUnmergedTree = true).fetchSemanticsNodes()[0].rect() }
                    val chip = rectOfTag("home-computer")
                    val all = keys + chip
                    val mid = keys[0].center.y
                    for (r in all) assertTrue(kotlin.math.abs(r.center.y - mid) <= 1f, "one line at $at: ${r} against the first key's middle $mid")
                    if (scale == 1f) for (r in all) assertTrue(kotlin.math.abs(r.height - keys[0].height) <= 1f, "one height at $at: ${r.height} against ${keys[0].height}")
                    assertTrue(chip.right <= w + 0.5f && chip.left >= 0f, "the chip in the window at $at: $chip")
                    // The name is cut where there isn't room for it: never on a second line.
                    val name = onAllNodes(hasText(long, substring = true) and hasAnyAncestor(hasTestTag("home-computer")), useUnmergedTree = true).fetchSemanticsNodes()
                    if (name.isNotEmpty()) assertTrue(name[0].rect().height < chip.height + 1f, "the name on one line at $at")
                }
            }
    }
    // ---- said once, and words in the person's font

    /** Every line the look draws, with its style and place, as [atlas.TextSeen] is told of it (a card is heard whole). */
    private class Lines : atlas.TextSeen {
        val now = java.util.concurrent.ConcurrentHashMap<Any, Triple<String, TextStyle, Rect>>()
        override fun seen(key: Any, text: String, style: TextStyle, at: LayoutCoordinates) {
            if (at.isAttached) now[key] = Triple(text, style, at.boundsInRoot())
        }
        override fun gone(key: Any) { now.remove(key) }
        fun all(text: String) = now.values.filter { it.first == text }
        fun family(text: String) = all(text).firstOrNull()?.second?.fontFamily
    }

    private val words = atlas.desktop.DesktopFonts.jakarta
    private val mono = atlas.desktop.DesktopFonts.mono

    private fun withCutText(id: SessionId): (JsonObject) -> Unit = { snap ->
        Kit.calm(snap)
        snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == id.value }.let { o ->
            o.members["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("computer_went_down"))
            o.members["asks"] = nebrio.model.wire.JsonArray(arrayListOf())
        }
    }

    @Test fun `a card says what cut it off once, and its words, project and model are in the chosen font`() {
        kit.pair(edit = withCutText(choirbook))
        kit.app.personalChoices().font(WordsFont.Jakarta)
        val lines = Lines()
        runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
            setContent { CompositionLocalProvider(atlas.LocalTextSeen provides lines) { Drawn(kit) } }
            kit.app.home.alerts.dismissBanner()
            val card = { p.groups.flatMap { it.cards }.first { it.sessionId == choirbook } }
            waitFor("cut off") { card().now?.text == nebrio.home.WordsHome.withCutText }
            // Two sessions share its name: sought by what it says whole.
            seek(card().spoken.substringBefore(". "))
            runCatching { waitFor("drawn") { lines.all(nebrio.home.WordsHome.withCutText).isNotEmpty() } }
                .onFailure { throw AssertionError("card ${card().title.text} / ${card().spoken} / group ${card().group}; lines seen: " + lines.now.values.map { it.first }.sorted() + "; groups " + p.groups.map { g -> g.group to g.cards.map { it.title.text } }, it) }
            // Said once: the line under it says only what it hasn't (here nothing of the same).
            // This card's lines: from its name down to the next card (other cards may be cut off too).
            val cut = lines.all(nebrio.home.WordsHome.withCutText).map { it.third.top }
            val top = lines.all(card().title.text).map { it.third.top }.filter { t -> cut.any { it > t && it - t < 40f } }.min()
            val titleSize = lines.all(card().title.text).first().second.fontSize
            val next = lines.now.values.filter { it.third.top > top + 40f && it.second.fontSize == titleSize && it.second.fontWeight == lines.all(card().title.text).first().second.fontWeight }.minOfOrNull { it.third.top } ?: Float.MAX_VALUE
            val own = lines.now.values.filter { it.third.top >= top && it.third.top < next }
            val said = own.filter { it.first.contains(nebrio.home.WordsHome.withCutText) }
            assertEquals(1, said.size, "said once: ${own.map { it.first }}")
            assertEquals(words, lines.family(nebrio.home.WordsHome.withCutText), "the card's line is words")
            assertEquals(words, lines.family(card().title.text))
            val c = card()
            listOfNotNull(c.model, c.lastActive).forEach { w -> lines.now.values.firstOrNull { it.first.contains(w) }?.let { assertEquals(words, it.second.fontFamily, "$w is words") } }
            c.project.let { pr -> lines.now.values.firstOrNull { it.first.contains(pr) }?.let { assertEquals(words, it.second.fontFamily, "the project's name is words") } }
            // Nothing on Home is in mono but what is asked to be run.
            val monoLines = lines.now.values.filter { it.second.fontFamily == mono }.map { it.first }
            val commands = p.groups.flatMap { it.cards }.mapNotNull { it.ask?.short?.text }
            assertTrue(monoLines.all { m -> commands.any { m.contains(it) } }, "only commands are mono on Home: $monoLines")
        }
    }

    @Test fun `in a session the agent's words and its events are in the chosen font, paths and commands in their own`() {
        val a = kit.pair(edit = Kit::calm)
        kit.app.personalChoices().font(WordsFont.Jakarta)
        val lines = Lines()
        runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
            setContent { CompositionLocalProvider(atlas.LocalTextSeen provides lines) { Drawn(kit) } }
            kit.app.home.alerts.dismissBanner()
            openSession(a.key, choirbook)
            val stopped = nebrio.talk.Words.event("stopped", "person", null)
            // Somebody reads above, or the list keeps going to its end, where the ask fills what is seen.
            waitFor("the chat") { kit.app.session(a.key, choirbook).picture.value.chat.rows.isNotEmpty() }
            kit.app.session(a.key, choirbook).chat.scrolled(false)
            waitFor("stopped by you") {
                runCatching { onNode(hasTestTag(ChatTags.list)).performScrollToNode(hasText(stopped, substring = true)) }
                lines.all(stopped).isNotEmpty()
            }
            assertEquals(words, lines.family(stopped), "\"$stopped\" is words")
            // The band: words, the model among them.
            val band = kit.app.session(a.key, choirbook).picture.value.header.band
            band.firstOrNull { it.part == BandPart.Model }?.let { m -> assertEquals(words, lines.family(m.value), "the model is words") }
            // What is in mono in a session is code: no line of the band or the chat's own words is.
            val chatWords = kit.app.session(a.key, choirbook).picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Event>().map { it.words }
            for (w in chatWords) lines.family(w)?.let { assertEquals(words, it, "$w is words") }
        }
    }

    @Test fun `a path keeps its own font on an ask, in a session's details and over a folder`() {
        val a = kit.pair()
        kit.app.personalChoices().font(WordsFont.Atkinson)
        val lines = Lines()
        runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
            setContent { CompositionLocalProvider(atlas.LocalTextSeen provides lines) { Drawn(kit) } }
            kit.app.home.alerts.dismissBanner()
            openSession(a.key, choirbook)
            val folder = kit.app.session(a.key, choirbook).picture.value.header.folder
            waitFor("the ask's folder") { lines.all(folder).isNotEmpty() }
            assertEquals(mono, lines.family(folder), "on the ask")
            part(SessionPart.Session)
            fun rows() = lines.now.filter { it.value.first == folder }
            waitFor("the files' row") { tagged(DetailsTags.projectFiles) && rows().size == 2 }
            assertEquals(setOf<Any?>(mono), rows().values.map { it.second.fontFamily }.toSet(), "in the details")
            clickTag(DetailsTags.projectFiles)
            waitFor("the folder") { kit.app.screen.value is nebrio.model.device.LastScreen.Screen.Folder && rows().size == 1 }
            assertEquals(mono, lines.family(folder), "over the folder")
        }
    }

    // ---- the details on a desktop

    @Test fun `the details begin with what it is set to, then their parts, then the part that is open`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        val a = kit.pair(edit = Kit::calm)
        drawn(1600f, 1400f) {
            openSession(a.key, choirbook)
            details()
            waitFor("used read") { kit.app.session(a.key, choirbook).picture.value.changes.use != null && has(WordsTalkFrame.used) }
            fun top(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().minOf { it.rect().top }
            val h = kit.app.session(a.key, choirbook).picture.value.header
            val first = listOf(DetailsTags.mode, DetailsTags.model).map { top(it) }
            assertEquals(1, first.toSet().size, "the mode and the model in one line: $first")
            assertTrue(first[0] < top(DetailsTags.parts))
            assertTrue(top(DetailsTags.parts) < onAllNodes(hasText(WordsTalkFrame.used), useUnmergedTree = true).fetchSemanticsNodes().minOf { it.rect().top })
            // What can be done to it, and where it is, stand under Session alone.
            assertFalse(has(WordsTalkFrame.sheetRename)); assertTrue(onAllNodes(hasText(h.folder) and hasAnyAncestor(hasTestTag("session-details")), useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "its folder")
            part(SessionPart.Session)
            waitFor("its facts") { has(h.folder) && has(WordsTalkFrame.sheetRename) }
            part(SessionPart.Overview)
            // The memory said once: by the meter ("Memory 58%"), not again in a sentence.
            val u = kit.app.session(a.key, choirbook).picture.value.changes.use!!
            // (A screen reader hears the sentence at the band.)
            if (u.percent != null) assertTrue(onAllNodes(hasText(u.memory), useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "the meter says it")
            // Above the conversation's part the facts its rows say aren't said again.
            assertFalse(has(listOfNotNull(h.caution, h.model, h.effort).joinToString(" · ")))
        }
    }

    // ---- the band's memory

    @Test fun `the band says 58 percent after Memory, and is heard whole`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            openSession(a.key, choirbook)
            val sc = kit.app.session(a.key, choirbook)
            details()
            waitFor("memory known") { sc.picture.value.changes.use?.percent != null && sc.picture.value.header.band.any { it.part == BandPart.Memory } }
            val pct = sc.picture.value.changes.use!!.percent!!
            val item = sc.picture.value.header.band.first { it.part == BandPart.Memory }
            waitFor("58%") { onAllNodes(hasText(item.brief) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.SessionTags.band)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            assertTrue(item.brief.endsWith("$pct%"))
            assertFalse(onAllNodes(hasText(item.value) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.SessionTags.band)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty(), "not the sentence")
            assertTrue(has(item.spoken), "heard whole")
        }
    }

    @Test fun `the memory as short as it goes - the share alone, about it, or not known`() {
        fun use(memory: String, percent: Int?) = nebrio.talk.MemoryPicture(memory, percent, nebrio.talk.MemoryPicture.Level.Fine, false, null, null, null, "09:00")
        assertEquals("58%", memoryBrief(use(nebrio.talk.Words.memoryShare(58, true), 58)))
        assertEquals("about 58%", memoryBrief(use(nebrio.talk.Words.memoryShare(58, false), 58)))
        assertNull(memoryBrief(use(nebrio.talk.Words.memoryUnknown("x"), null)))
    }
    // ---- The same, drawn, at 320, 360, 1100 and 1600dp, at 100% and 200%, under a finger and a pointer

    @Test fun `gallery - the changed places where a person reaches them`() {
        val dir = galleryOf("widths")
        val shots = listOf(Triple(atlas.Pointing.Touch, Size(320f, 760f), 1f), Triple(atlas.Pointing.Touch, Size(360f, 800f), 1f), Triple(atlas.Pointing.Touch, Size(360f, 800f), 2f),
            Triple(atlas.Pointing.Pointer, Size(1100f, 760f), 1f), Triple(atlas.Pointing.Pointer, Size(1600f, 900f), 1f), Triple(atlas.Pointing.Pointer, Size(1600f, 900f), 2f))
        for ((pointing, size, scale) in shots) {
            kit.close(); kit = Kit(desktop = pointing == atlas.Pointing.Pointer, pointing = pointing)
            kit.w.device.launcher = true
            val a = kit.pair(name = "build-machine-in-the-basement", edit = withCutText(choirbook))
            kit.app.personalChoices().font(WordsFont.Jakarta)
            val tag = "${size.width.toInt()}_${pointing.name.lowercase()}_${(scale * 100).toInt()}"
            runSkikoComposeUiTest(size, Density(1f)) {
                setContent { Drawn(kit, fontScale = scale) }
                kit.app.home.alerts.dismissBanner()
                fun snap(name: String) {
                    waitForIdle()
                    javax.imageio.ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", java.io.File(dir, "${name}_$tag.png"))
                }
                waitFor("home") { tagged("home-computer") }
                seek(p.groups.flatMap { it.cards }.first { it.sessionId == choirbook }.spoken.substringBefore(". "))
                snap("home")
                openChoices(); snap("choices")
                reach(hasTestTag("choices:band")); onAllNodes(hasTestTag("choices:band"), useUnmergedTree = true)[0].inSight(); snap("choices_band")
                if (pointing == atlas.Pointing.Pointer) { reach(hasTestTag("choices:desktop")); onAllNodes(hasTestTag("choices:desktop"), useUnmergedTree = true)[0].inSight(); snap("choices_desktop") }
                // Back out of the choices first: opened over them, the settings stay behind them in the same pane.
                fun onChoices() = listOf("choices:size", "choices:font", "choices:enter", "choices:band", "choices:desktop").any { tagged(it) }
                // Each Back waited out: a second one pressed too early would close the settings opened next.
                repeat(3) { if (onChoices()) { press(WordsHomeFrame.iconBack); runCatching { waitUntil(timeoutMillis = 5_000) { !onChoices() } } } }
                kit.app.home.nav.open(LastScreen.Screen.Settings)
                // Beside the choices the settings' own list was scrolled along by [reach], so the row is looked for in it.
                waitFor("settings") { reach(hasText(WordsChoices.title)); has(WordsChoices.title) && !onChoices() }
                if (pointing == atlas.Pointing.Pointer) { waitFor("computer") { seeTag(nebrio.screens.manage.SettingsTags.computer) }; onAllNodes(hasTestTag(nebrio.screens.manage.SettingsTags.computer), useUnmergedTree = true)[0].inSight() }
                snap("settings")
                openSession(a.key, choirbook)
                snap("session")
                details()
                waitFor("used") { has(WordsTalkFrame.used) }
                snap("details")
            }
        }
        assertTrue(dir.listFiles()!!.count { it.extension == "png" } >= 39)
    }
    @Test fun `a pairing the keychain refused says so and why, and Try again goes on once it opens`() {
        kit.w.keys.failing = nebrio.platform.KeychainException(nebrio.model.connection.KeychainTrouble.Refused)
        val (s, g) = kit.server()
        drawn {
            kit.app.connections.pairing.offer(s.link(listOf(g.address)), nebrio.model.connection.PairingLink.From.Pasted)
            waitFor("the failure") { kit.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.Failed }
            val f = kit.app.home.welcome.picture.value.showing as nebrio.home.WelcomePicture.Showing.Failed
            waitFor("said, with Try again") { has(f.headline) && has(f.next) && f.retry != null && has(f.retry!!) }
            kit.w.keys.failing = null
            press(f.retry!!)
            waitFor("paired") { kit.app.connections.pairing.attempt.value?.stage is nebrio.model.connection.PairingAttempt.Stage.Paired }
        }
    }
}
