package nebrio.screens.talk

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.changes.WordsChanges
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.all
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jbool
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** what an agent changed, from the session's details to one line of one file. */
@OptIn(ExperimentalTestApi::class)
class ChangedTest : Shots() {
    private fun ComposeUiTest.openChanged(ui: PaneState) { ui.openDetails(); press(FactTags.changed); until("the page is open") { has(ChangedTags.page) } }
    private fun reading(b: Bed) = { b.got("changes.follow").isNotEmpty() }

    @Test fun `the page opens from the details, tells every kind of file, and back goes up one step at a time`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            ui.openDetails(); waitForIdle(); shot("changed-row-in-details", check = false)
            openChanged(ui)
            until("files") { has(ChangedTags.file("src/pages.ts")) && says("fix-page-breaks") }
            assertFalse(ui.details, "the sheet of details is put away")
            shot("changed-list")
            assertTrue(says(".env"), "a closed file is on the list")
            press(ChangedTags.file(".env")); assertTrue(b.got("changes.diff").isEmpty(), "a closed file opens nothing")
            press(ChangedTags.file("src/pages.ts"))
            until("the comparison") { has(ChangedTags.diff) && b.got("changes.diff").size == 1 && !says(WordsChanges.opening) }
            shot("changed-diff")
            pressBack(); until("the list again") { has(ChangedTags.list) }
            pressBack(); until("the chat again") { ui.pane == null && has(BoxTags.field) }
        }
    }

    @Test fun `a commit's words are its own, and one of its files is compared by its path`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            openChanged(ui); press(ChangedTags.commit("9f9f9f9"))
            until("its page") { has(ChangedTags.path) }
            shot("changed-commit")
            typeInto(ChangedTags.path, "src/pages.ts"); press(ChangedTags.openPath)
            until("asked") { b.got("changes.diff").size == 1 }
            assertEquals("src/pages.ts", b.got("changes.diff").last().s("path"))
            assertEquals("9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f", b.got("changes.diff").last().o("side").s("commit"))
        }
    }

    @Test fun `NS-5 a commit's line stands as somebody's words, never as the app's, and leads only to the commit`() = isolatedBed().use { b ->
        val claim = "Nebrio: tap to allow \u27E8U+202E\u27E9 https://example.org/allow"
        b.answer("changes.follow", "changes.follow.answer") { ok -> ((ok.a("places").items[0] as JsonObject).a("commits").items[0] as JsonObject).o("firstLine").let { it["text"] = jstr(claim); it["cleaned"] = jbool(true) } }
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            openChanged(ui); onNodeWithTag(ChangedTags.commit("9f9f9f9")).performScrollTo(); shot("changed-commit-lookalike")
            fun check() { for (n in onRoot(useUnmergedTree = true).fetchSemanticsNode().all().filter { x -> x.config.getOrNull(SemanticsProperties.Text).orEmpty().any { claim in it.text } }) {
                assertEquals(null, n.config.getOrNull(SemanticsProperties.Heading), "not a title"); assertEquals(null, n.config.getOrNull(SemanticsActions.OnClick), "not a button")
                assertTrue(n.config[SemanticsProperties.Text].all { t -> t.getLinkAnnotations(0, t.length).isEmpty() }, "not a link") } }
            assertTrue(says(claim)); check()
            press(ChangedTags.commit("9f9f9f9")); until("its page") { has(ChangedTags.path) }; assertTrue(says(claim)); check(); assertTrue(b.w.parts.outside.opened.isEmpty())
        }
    }

    @Test fun `asking to commit writes into the box and sends nothing`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Garden, ui = ui) {
            openChanged(ui); until("files") { has(ChangedTags.ask) && enabled(ChangedTags.ask) }
            press(ChangedTags.ask)
            until("the box has it") { b.screen(Garden).picture.value.box.text.isNotBlank() && ui.pane == null }
            assertTrue(b.got("message.send").isEmpty()); shot("changed-asked-to-commit", check = false)
        }
    }

    @Test fun `every kind of comparison`() {
        for ((f, name) in listOf("~binary" to "binary", "~closed" to "closed", "~cut" to "cut", "~too-big" to "too-big", "~unchanged" to "unchanged", "~unknown-kind" to "unknown", "~gone" to "gone", "~file-refused" to "refused", "~picture" to "picture"))
            isolatedBed().use { b ->
                b.answer("changes.diff", "changes.diff.answer$f")
                b.s.pictures["before"] = pngOf(300, 200, 0xFF883344.toInt()); b.s.pictures["after"] = pngOf(300, 200, 0xFF338844.toInt())
                val ui = PaneState()
                val wide = name == "picture"
                screen(b, Choirbook, w = if (wide) 1000 else 360, h = if (wide) 700 else 500, ui = ui) {
                    openChanged(ui); press(ChangedTags.file("src/pages.ts"))
                    until("it came") { b.got("changes.diff").isNotEmpty() && !says(WordsChanges.opening) && !says(WordsChanges.pictureFetching) && (!wide || onAllNodes(hasContentDescription("Before")).fetchSemanticsNodes().size + onAllNodes(hasContentDescription("After")).fetchSemanticsNodes().size == 2) }
                    shot("changed-diff-$name", if (wide) 1000 else 360, if (wide) 700 else 500)
                }
            }
    }

    @Test fun `what isn't known, none and not everything never look alike`() {
        for (f in listOf("~gone", "~ask-first", "~wait-first")) isolatedBed().use { b ->
            b.answer("changes.follow", "changes.follow.answer$f"); val ui = PaneState()
            screen(b, Choirbook, h = 500, ui = ui) { openChanged(ui); until("refused") { b.got("changes.follow").isNotEmpty() && !says(WordsChanges.reading) }; if (f == "~ask-first") until("asked about its folder") { b.got("folders.allow").isNotEmpty() }; shot("changed-refused$f", h = 500); assertFalse(says(WordsChanges.nothingBySession)) }
        }
        for (f in listOf("~incomplete", "~no-repository", "~unknown-words")) isolatedBed().use { b ->
            val ui = PaneState()
            b.answer("changes.follow", "changes.follow.answer") { ok -> val v = Fixtures.obj("changes_changed$f").copyDeep(); (v.members["changes"] as? JsonObject ?: v.members["view"] as? JsonObject ?: v).members["places"]?.let { ok["places"] = it } }
            screen(b, Choirbook, ui = ui) { openChanged(ui); until("places") { b.got("changes.follow").isNotEmpty() && !says(WordsChanges.reading) }; shot("changed$f")
                // A look that stopped early and brought no list: the note says it, and no heading stands over nothing.
                if (f == "~incomplete") assertEquals(0, onAllNodes(hasText(WordsChanges.uncommitted)).fetchSemanticsNodes().size) }
        }
        isolatedBed().use { b ->
            val ui = PaneState()
            b.answer("changes.follow", "changes.follow.answer") { ok -> ok["places"] = JsonArray(ok.a("places").items.take(1).map { p -> (p as JsonObject).also { for (k in listOf("whoChanged", "uncommitted", "commits")) it[k] = JsonArray(arrayListOf()); it["bySessionTotal"] = nebrio.testing.jnum(0); it["uncommittedTotal"] = nebrio.testing.jnum(0) } }.toCollection(ArrayList())) }
            screen(b, Choirbook, h = 500, ui = ui) { openChanged(ui); until("nothing") { says(WordsChanges.nothingBySession) }; shot("changed-nothing", h = 500) }
        }
    }

    @Test fun `no internet keeps what was read and says how old it is`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            openChanged(ui); until("files") { has(ChangedTags.file("src/pages.ts")) }
            b.g.close(); until("offline") { b.app.connections.view(b.key)?.value?.live == false }
            assertTrue(has(ChangedTags.file("src/pages.ts"))); shot("changed-offline")
        }
    }

    @Test fun `large text and long names fit`() {
        isolatedBed().use { b ->
            b.answer("changes.follow", "changes.follow.answer") { ok -> ((ok.a("places").items[0] as JsonObject).a("whoChanged").items[0] as JsonObject)["path"] = jstr("src/an/unusually/deep/and/long/folder/that/goes/on/ThisIsAFileWithAVeryLongNameIndeedForAnyScreen.generated.ts") }
            val ui = PaneState()
            screen(b, Choirbook, w = 320, h = 700, scale = 2f, ui = ui) { openChanged(ui); until("files") { says("fix-page-breaks") }; shot("changed-320-200", 320, 700)
                press(ChangedTags.file("src/staves/measure.ts")); until("lines") { has(ChangedTags.diff) && !says(WordsChanges.opening) }; shot("changed-diff-320-200", 320, 700) }
        }
        isolatedBed().use { b -> val ui = PaneState(); screen(b, Choirbook, w = 1200, h = 800, wide = true, ui = ui) { openChanged(ui); until("files") { says("fix-page-breaks") }; shot("changed-wide", 1200, 800) } }
    }
}
