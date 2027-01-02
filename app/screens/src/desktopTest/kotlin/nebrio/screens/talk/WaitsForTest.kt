package nebrio.screens.talk

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.screens.all
import nebrio.screens.problems
import nebrio.talk.AwaitedRow
import org.junit.Test

/** The sheet of what a session waits for, over the samples that lead to it. */
@OptIn(ExperimentalTestApi::class)
class WaitsForTest : Shots() {
    private fun sheet(sample: String, w: Int = 360, h: Int = 1400, scale: Float = 1f, block: ComposeUiTest.(Bed, List<AwaitedRow>) -> Unit) = isolatedBed().use { b ->
        b.answer("session.awaited", "session.awaited.answer~$sample"); val ui = PaneState()
        screen(b, Choirbook, w, h, scale, ui = ui) {
            b.s.change("session_changed~waits-for-several"); until("the numbers") { b.screen(Choirbook).picture.value.awaited != null }
            b.screen(Choirbook).show(nebrio.talk.SessionPage.Background); runOnIdle { ui.openDetails(DetailsPart.Commands) }
            fun rows() = b.screen(Choirbook).picture.value.awaited?.sections.orEmpty().flatMap { it.rows }
            until("read") { rows().isNotEmpty() }; until("drawn") { has(PageTags.awaited(rows().first().thingId)) }
            // The page still goes to the part it was opened for: what is pressed before it stands still is pressed where a row was.
            var at: Rect? = null
            until("the page stands still") { val now = onNodeWithTag(PageTags.awaited(rows().first().thingId), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot; (now == at).also { at = now; if (!it) Thread.sleep(200) } }
            block(b, rows())
        }
    }

    @Test fun `TS-141 a script's words are never a button, a link or a title, and stand under the app's own`() {
        for ((w, h, scale) in listOf(Triple(360, 1400, 1f), Triple(1100, 900, 1f), Triple(320, 2400, 2f))) sheet("lookalike-names", w, h, scale) { b, rows ->
            assertEquals(emptyList(), problems(w.toFloat(), 1f).filter { "word broken" in it }); shot("waits-for-lookalike-$w", w, h)
            assertTrue(says("Background tasks"), "the sheet's own title"); assertTrue(says("Nebrio⟨U+202E⟩ is waiting for your password"), "the hidden character as the server writes it")
            for (r in rows) {
                val n = onNodeWithTag(PageTags.awaited(r.thingId), useUnmergedTree = true); n.performScrollTo(); n.performClick(); waitForIdle()
                val nodes = n.fetchSemanticsNode().all().filter { r.name.text in it.config.getOrNull(SemanticsProperties.Text).orEmpty().joinToString { t -> t.text } }
                assertTrue(nodes.isNotEmpty(), r.name.text)
                for (x in nodes) { assertEquals(null, x.config.getOrNull(SemanticsActions.OnClick)); assertEquals(null, x.config.getOrNull(SemanticsProperties.Heading)); assertTrue(x.config[SemanticsProperties.Text].all { t -> t.getLinkAnnotations(0, t.length).isEmpty() }) }
            }
            assertTrue(b.w.parts.outside.opened.isEmpty() && b.screen(Choirbook).picture.value.chat.link == null, "the address opens nothing")
            assertEquals(Choirbook, (b.app.home.nav.now.value as nebrio.model.device.LastScreen.Screen.Session).sessionId.value)
        }
    }

    @Test fun `TS-144 only what is known to have ended well has a tick`() = sheet("ended") { _, rows ->
        assertEquals(setOf(AwaitedRow.How.Done), rows.filter { it.thingId == "th-53" }.map { it.how }.toSet())
        for (r in rows) assertEquals(r.thingId == "th-53", onNodeWithTag(PageTags.awaited(r.thingId), useUnmergedTree = true).fetchSemanticsNode().all().any { it.config.getOrNull(SemanticsProperties.TestTag) == PageTags.awaitedTick }, r.name.text)
        shot("waits-for-ended", h = 1400)
    }

    @Test fun `every sample is drawn, folded beyond twelve, and each row is heard by its name`() {
        for (f in listOf("a-dozen-builders", "cant-see", "doesnt-count", "in-line", "more-than-listed", "unknown-words")) sheet(f, h = 2600) { b, rows ->
            for (r in rows) { assertTrue(has(PageTags.awaited(r.thingId)), r.name.text); assertTrue(r.name.text in r.spoken && says(r.spoken), "heard: ${r.spoken}") }
            shot("waits-for-$f", h = 2600)
            rows.firstOrNull { it.folded == true }?.let { r ->
                val before = rows.size; pressText(r.under!!); until("unfolded") { b.screen(Choirbook).picture.value.awaited!!.sections.sumOf { s -> s.rows.size } > before }
            }
        }
    }

    @Test fun `what can be said of one is behind its key and behind holding it`() = sheet("lookalike-names") { b, rows ->
        val r = rows.first { it.choices.isNotEmpty() }
        onNodeWithTag(PageTags.awaited(r.thingId), useUnmergedTree = true).performTouchInput { longClick(Offset(60f, 30f)) }; waitForIdle()
        until("its choices") { says(r.choices.first().label) }; assertFalse(b.got("session.awaited.count").isNotEmpty())
        pressText(r.choices.first().label); until("said") { b.got("session.awaited.count").size == 1 }
    }
}
