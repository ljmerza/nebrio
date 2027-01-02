package nebrio.screens

import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.model.device.KeysTo
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import atlas.Pointing
import nebrio.app.App
import nebrio.manage.SignInTerminal
import nebrio.screens.apps.TerminalWire
import nebrio.screens.parts.TerminalAround
import nebrio.screens.parts.TerminalDoes
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import nebrio.window.TerminalMouse
import nebrio.window.WordsWindow

// The joint of a terminal, a session's or a sign-in's: what is looked at in it ([TermSight]) beside the core's own.

private fun App.sight(link: TerminalWire) = TermSight(link, resizeText = window::textSize)

/** What a session's terminal can do and an agent's sign-in's too; the rest does nothing there. */
internal abstract class SightDoes(private val app: App, where: Surroundings, link: TerminalWire) : TerminalDoes {
    val sight = app.sight(link)
    override fun textSize(n: Int) = app.window.textSize(n)
    override fun find(open: Boolean) { if (open) sight.finding = true else sight.closeFind() }
    override fun look(words: String) = sight.find(words)
    override fun findStep(by: Int) = sight.findStep(by)
    override fun copySelected() { sight.look.selectedText()?.let(app.platform.clipboard::copy); sight.focusAsked++ }
    override fun pasteHere() { sight.look.paste(app.platform.clipboard.text(), sight.link); sight.changed(); sight.focusAsked++ }
    override fun selectAll() { sight.look.selectAll(); sight.changed(); sight.focusAsked++ }
    override val surface: (@Composable (Modifier) -> Unit)? = where.terminal?.let { draw -> { m -> draw(sight, m) } }
}

internal class SessionTerminalDoes(app: App, where: Surroundings, private val t: TerminalPage) : SightDoes(app, where, TerminalWire.of(t)) {
    override fun open() = t.open()
    override fun type(keys: String) = t.type(keys)
    override fun key(k: TerminalPage.Keys) = t.key(k)
    override fun resize(cols: Int, rows: Int) = t.resize(cols, rows)
    override fun takeSize() = t.takeSize()
    override fun close() = t.close()
    override fun pasteYes() { t.pasteYes(); sight.focusAsked++ }
    override fun pasteNo() { t.pasteNo(); sight.focusAsked++ }
    override fun link(address: String) = t.link(address)
    override fun linkYes() { t.linkYes(); sight.focusAsked++ }
    override fun linkNo() { t.linkNo(); sight.focusAsked++ }

    /** What stands around it now. */
    @Composable
    fun around(app: App, where: Surroundings): TerminalAround {
        val keys by t.keysTo.collectAsState()
        val paste by t.pasteQuestion.collectAsState()
        val link by t.linkQuestion.collectAsState()
        return aroundOf(app, where, sight).copy(keysLine = keysLine(where, keys), paste = paste, link = link)
    }
}

internal class SignInTerminalDoes(app: App, where: Surroundings, private val t: SignInTerminal, private val keys: MutableStateFlow<KeysTo> = MutableStateFlow(KeysTo.Window)) : SightDoes(app, where, TerminalWire.of(t, { keys.value = it })) {
    override fun type(keys: String) = t.type(keys)
    override fun key(k: TerminalPage.Keys) = t.key(k)
    override fun resize(cols: Int, rows: Int) = t.resize(cols, rows)
    override fun close() = t.close()
    override fun pasteYes() { t.pasteYes(); sight.focusAsked++ }
    override fun pasteNo() { t.pasteNo(); sight.focusAsked++ }

    @Composable
    fun around(app: App, where: Surroundings): TerminalAround {
        val paste by t.pasteQuestion.collectAsState()
        return aroundOf(app, where, sight).copy(keysLine = keysLine(where, keys.collectAsState().value), paste = paste)
    }
}

/** Where the keys go, always said where there is a keyboard to ask about: the words are about one, and about a click. */
private fun keysLine(where: Surroundings, to: KeysTo) = if (where.pointing == Pointing.Pointer) WordsWindow.keysTo(to, WordsWindow.leaveKey) else null

/** The size of its text, what is looked for in it, and whether a phone's keys are offered. */
@Composable
private fun aroundOf(app: App, where: Surroundings, sight: TermSight): TerminalAround {
    val size = app.window.picture.collectAsState().value.textSize
    SideEffect { sight.textSize = size }
    @Suppress("UNUSED_VARIABLE") val drawn = sight.drawn // the matches change with what is written
    val theirs = (sight.link.picture.collectAsState().value as? TerminalPicture.Open)?.modes?.mouse.let { it != null && it != TerminalMouse.Off && it != TerminalMouse.NotKnown }
    return TerminalAround(keysRow = where.pointing == Pointing.Touch, textSize = size, selected = sight.look.selected != null, menu = where.pointing == Pointing.Pointer && !theirs, query = if (sight.finding) sight.look.query else null,
        found = WordsWindow.found(sight.look.match + 1, sight.look.matches.size))
}
