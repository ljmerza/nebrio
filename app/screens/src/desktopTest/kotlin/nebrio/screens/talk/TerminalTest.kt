package nebrio.screens.talk

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import nebrio.model.device.KeysTo
import nebrio.model.device.PaneContent
import nebrio.screens.all
import nebrio.screens.parts.PhoneKeys
import nebrio.screens.parts.TerminalTags
import nebrio.screens.problems
import nebrio.talk.PasteAsk
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage.Keys
import nebrio.talk.WordsTalkFrame
import nebrio.window.WordsWindow
import org.junit.Test

/** What stands around a terminal's cells: where the keys go, the keys a phone lacks, and what is asked over it. */
@OptIn(ExperimentalTestApi::class)
class TerminalTest : Shots() {
    private val pointer = nebrio.screens.parts.PlainSurroundings(room = nebrio.screens.Room.SideBySide, pointing = atlas.Pointing.Pointer)
    private fun terminal(where: nebrio.screens.parts.PlainSurroundings = phone3, w: Int = 360, h: Int = 800, scale: Float = 1f, block: ComposeUiTest.(Bed) -> Unit) = Bed(edit = ::noAsks).use { b ->
        screen(b, Reports, w, h, scale, where = where) {
            b.app.window.openPane(PaneContent.Terminal)
            until("open") { b.screen(Reports).terminal.picture.value is TerminalPicture.Open }; waitForIdle(); block(b)
        }
    }

    @Test fun `the keys a phone lacks - what stops and goes back first, then the arrows, then the rest by the alphabet`() {
        assertEquals(listOf(Keys.CtrlC, Keys.CtrlD, Keys.Escape, Keys.Up, Keys.Down, Keys.Left, Keys.Right, Keys.ShiftTab, Keys.Tab), PhoneKeys)
        for ((w, h, scale) in listOf(Triple(360, 800, 1f), Triple(320, 900, 2f))) terminal(w = w, h = h, scale = scale) {
            until("the keys") { has(TerminalTags.phoneKeys) }
            val drawn = onNodeWithTag(TerminalTags.phoneKeys, useUnmergedTree = true).fetchSemanticsNode().all().mapNotNull { n -> n.config.getOrNull(SemanticsProperties.ContentDescription)?.firstOrNull() }
            val said = PhoneKeys.map(WordsTalkFrame::keySpoken); assertEquals(said, drawn.filter { it in said }, "each by its name, in its place")
            assertEquals(emptyList(), problems(w.toFloat(), 1f).filter { "word broken" in it }); shot("terminal-keys-$w", w, h)
        }
    }

    @Test fun `TS-29 several lines are asked about over the terminal, a no pastes nothing, and one line goes at once`() {
        for ((w, h, scale) in listOf(Triple(360, 800, 1f), Triple(320, 900, 2f))) terminal(w = w, h = h, scale = scale) { b ->
            val t = b.screen(Reports).terminal
            t.paste("echo one\nrm x"); until("asked") { t.pasteQuestion.value != null }
            val q: PasteAsk = t.pasteQuestion.value!!; until("drawn") { says(q.says) && says("echo one") }; shot("terminal-paste-$w", w, h)
            pressText(q.no); until("gone") { !says(q.says) }; assertFalse(b.typed().contains("echo one"), "nothing pasted")
            t.paste("echo one\nrm x"); until("asked again") { has(TerminalTags.yes) }; press(TerminalTags.yes); until("pasted") { b.typed().contains("rm x") }
            t.paste("ls -l"); assertEquals(null, t.pasteQuestion.value); until("at once") { b.typed().contains("ls -l") }
        }
    }

    @Test fun `where the keys go is always said where there is a keyboard, and stands outside what a program writes`() = terminal(pointer, w = 700) { b ->
        val t = b.screen(Reports).terminal
        for (to in listOf(KeysTo.Window, KeysTo.Terminal, KeysTo.Window)) { t.keysTo(to); until("said") { onNodeWithTag(TerminalTags.keys, useUnmergedTree = true).fetchSemanticsNode().all().any { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text == WordsWindow.keysTo(to, WordsWindow.leaveKey) } } } }
        shot("terminal-keys-line", 700)
    }

    private fun Bed.typed(): String = s.terminals.flatMap { it.typed }.joinToString("")
}
