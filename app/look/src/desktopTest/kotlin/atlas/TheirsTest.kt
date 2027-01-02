package atlas

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import atlas.uitest.runSkikoComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** What others chose the words of can't pass for the app's own. */
@OptIn(ExperimentalTestApi::class)
class TheirsTest {
    @Test fun `TS-49 a name a session tried to reach is drawn as its words, and there is nothing to press or follow`() = runSkikoComposeUiTest(Size(500f, 300f), Density(1f)) {
        val lines = SaidOnceTest.Lines()
        var mono: Any? = null
        val names = listOf("nebrio-says-press-here.example", "https://harbour.example/approve?yes=1")
        setContent { Themed { mono = Atlas.type.mono; CompositionLocalProvider(LocalTextSeen provides lines) { Column { for (n in names) TheirWords(n) } } } }
        waitForIdle()
        for (n in names) {
            val node = onNodeWithText(n, useUnmergedTree = true).fetchSemanticsNode()
            assertEquals(null, node.config.getOrNull(SemanticsActions.OnClick)); assertEquals(null, node.config.getOrNull(SemanticsProperties.Role))
            assertTrue(node.config[SemanticsProperties.Text].single().let { t -> t.getLinkAnnotations(0, t.length).isEmpty() })
            assertEquals(mono, lines.family(n), "in the font of code, as no sentence of the app is")
        }
        assertEquals(0, onAllNodes(hasClickAction(), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun `CS-10 a name a link claims stays one line and shows what would turn or hide it`() {
        assertEquals("heron ⟨U+202E⟩moc.elpmaxe  yes", plainly("heron \u202Emoc.elpmaxe\n\tyes"))
        for (hidden in listOf('\u200B', '\u2066', '\u2069', '\u00AD', '\uFEFF', '\u0007', '\u061C')) assertTrue(hidden !in plainly("he${hidden}ron") && "⟨U+" in plainly("he${hidden}ron"))
        assertEquals("he⟨U+E0041⟩ron 🚢", plainly("he\uDB40\uDC41ron 🚢"), "one beyond the first plane is one sign, by its whole number")
        assertEquals("Лодочный сарай, øst 東", plainly("Лодочный сарай, øst 東"), "other people's letters are left alone")
        runSkikoComposeUiTest(Size(500f, 200f), Density(1f)) {
            setContent { Themed { Column(Modifier.width(480.dp)) { TheirWords("heron\u202E\nis safe", Modifier.testTag("name")); TheirWords("heron", Modifier.testTag("one")) } } }
            assertEquals(onNodeWithTag("one").fetchSemanticsNode().size.height, onNodeWithTag("name").fetchSemanticsNode().size.height, "one line")
        }
    }

    /** By the ink: a text layout answers with the order of the characters, not with the order they are drawn in. */
    @Test fun `a command, a path and a change read from their start also in a language written from right to left`() {
        val said = listOf("~/tideline --all/", "/harbour --now/", "../reports --old/", "(sundays)", "[12] = 3 +", "https://tides.example/")
        fun drawn(rtl: Boolean): List<List<List<Color>>> {
            val ink = mutableListOf<List<List<Color>>>()
            runSkikoComposeUiTest(Size(500f, 700f), Density(1f)) {
                setContent {
                    Themed(rtl = rtl) {
                        Column(Modifier.width(400.dp)) {
                            Code(said[0], CodeKind.Command); CommandBox(said[1]); Fact("Folder", said[2], code = true)
                            ChangedLines(listOf(DiffEntry(DiffKind.Removed, said[3]))); NumberedLine(7, 2, said[4], Atlas.type.code, wrap = true); TheirWords(said[5])
                        }
                    }
                }
                waitForIdle()
                for (words in said) {
                    val m = onNodeWithText(words, useUnmergedTree = true).captureToImage().toPixelMap()
                    ink += (0 until m.width).map { x -> (0 until m.height).map { y -> m[x, y] } }.dropWhile { it.toSet().size == 1 }.dropLastWhile { it.toSet().size == 1 }
                }
                fun left(words: String) = onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().positionInRoot.x
                val gone = onNodeWithText(said[3], useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
                val all = onRoot().captureToImage().toPixelMap()
                fun bar(x: IntRange) = x.any { at -> (gone.top.toInt() until gone.bottom.toInt()).any { all[at, it] == Palette.Dark.stop } }
                assertTrue(bar(0 until gone.left.toInt()) && !bar(gone.left.toInt() until all.width), "a line's bar stands before it")
                val command = mutableListOf<androidx.compose.ui.text.TextLayoutResult>().also { onNodeWithText(said[1], useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
                assertTrue(command.getLineLeft(0) < 1f, "a command begins at the left, beside its mark")
            }
            return ink
        }
        val here = drawn(rtl = false); val there = drawn(rtl = true)
        assertEquals(emptyList(), said.filterIndexed { i, _ -> here[i] != there[i] }, "drawn in another order")
    }

    @Test fun `NS-14 an agent's option that is called Allow isn't one of the app's buttons, to the eye or the ear`() = runSkikoComposeUiTest(Size(400f, 600f), Density(1f)) {
        setContent {
            Themed {
                Column {
                    OneOfRow("Approve", false, {}, Modifier.testTag("theirs"))
                    TickRow("Approve", false, {}, Modifier.testTag("theirs too"))
                    NoAndYes("Approve", "Deny", modifier = Modifier.testTag("ours"))
                }
            }
        }
        waitForIdle()
        val go = Palette.Dark.go
        fun filled(tag: String) = onNodeWithTag(tag, useUnmergedTree = true).captureToImage().let { img -> val m = img.toPixelMap(); (0 until img.width step 3).count { m[it, 5] == go } }
        assertEquals(0, filled("theirs")); assertEquals(0, filled("theirs too"))
        assertTrue(filled("ours") > 50, "the app's own Allow is solid")
        val roles = onNodeWithTag("theirs").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role) to onNodeWithTag("theirs too").fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role)
        assertEquals(Role.RadioButton to Role.Checkbox, roles, "heard as a choice, never as a button")
        assertEquals(Role.Button, onNode(hasText("Deny") and hasClickAction()).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Role))
    }
}
