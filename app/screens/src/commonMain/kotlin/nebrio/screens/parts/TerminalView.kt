package nebrio.screens.parts

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Code
import atlas.CodeKind
import atlas.Dialog
import atlas.IconKey
import atlas.InputKind
import atlas.Menu
import atlas.MenuItem
import atlas.Metrics
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import atlas.opensMenu
import atlas.rememberMenu
import nebrio.manage.WordsChoices
import nebrio.talk.LinkAsk
import nebrio.talk.Links
import nebrio.talk.PasteAsk
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages
import nebrio.window.TerminalText
import nebrio.window.WordsWindow

/** The terminal's functions: the core's (a session's TerminalScreen, or an agent's own sign-in's), and what is looked at in it. */
interface TerminalDoes {
    fun open() {}
    fun type(keys: String) {}
    fun key(k: TerminalPage.Keys) {}
    fun resize(cols: Int, rows: Int) {}
    fun takeSize() {}
    fun close() {}
    /** The question before several lines are pasted. */
    fun pasteYes() {}
    fun pasteNo() {}
    /** An address in it was pressed; the question before it is opened. */
    fun link(address: String) {}
    fun linkYes() {}
    fun linkNo() {}
    fun textSize(n: Int) {}
    /** The box to find in: opened, typed into, the next or the one before ([findStep]). */
    fun find(open: Boolean) {}
    fun look(words: String) {}
    fun findStep(by: Int) {}
    /** Its menu: the selection copied, the clipboard pasted, everything selected. */
    fun copySelected() {}
    fun pasteHere() {}
    fun selectAll() {}

    /** The terminal as the system draws it (Surroundings.terminal), or null where only its text can be shown. */
    val surface: (@Composable (Modifier) -> Unit)? get() = null
}

/** What stands around a terminal's cells now, as the core and the finding have it. */
@Immutable
data class TerminalAround(
    /** Where the keys go, always said where there is a keyboard to ask about; null: a phone's. */
    val keysLine: String? = null,
    /** Whether the keys a phone's keyboard lacks are offered, and a line to type. */
    val keysRow: Boolean = true,
    /** The second button opens its menu here: a mouse, and a program that doesn't ask for the mouse itself. */
    val menu: Boolean = false,
    /** Something in it is selected. */
    val selected: Boolean = false,
    val textSize: Int = TerminalText.First,
    val paste: PasteAsk? = null,
    val link: LinkAsk? = null,
    /** What is looked for; null: the box is closed. */
    val query: String? = null,
    /** "3 of 12", or that there is none. */
    val found: String? = null,
)

object TerminalTags { const val find = "terminal-find"; const val sizes = "terminal-sizes"; const val keys = "terminal-keys-line"; const val phoneKeys = "terminal-phone-keys"; const val yes = "terminal-yes" }

/** The keys of a terminal's bar: finding in it, and the size of its text. */
@Composable
internal fun TerminalBarKeys(a: TerminalAround, term: TerminalDoes) {
    var sizes by remember { mutableStateOf(false) }
    IconKey(AtlasIcon.Search, { term.find(a.query == null) }, label = WordsWindow.findHint, lit = a.query != null)
    IconKey(AtlasIcon.Sliders, { sizes = true }, Modifier.testTag(TerminalTags.sizes), label = WordsChoices.headingTextSize)
    Sheet(sizes, { sizes = false }, title = WordsChoices.headingTextSize) {
        SheetTitle(WordsChoices.headingTextSize)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Button(WordsChoices.smaller, { term.textSize(a.textSize - 1) }, Modifier.weight(1f), enabled = a.textSize > TerminalText.Smallest)
            Text(a.textSize.toString(), style = Atlas.type.title)
            Button(WordsChoices.larger, { term.textSize(a.textSize + 1) }, Modifier.weight(1f), enabled = a.textSize < TerminalText.Largest)
        }
    }
}

/**
 * An open terminal: whose size it has and taking it over, the box to find in, its cells as the system draws them (where it
 * draws none, the latest whole screen as text), under them where the keys go, and on a phone the keys its keyboard lacks.
 * The questions about pasting and about an address stand over it. One for a session's terminal and for a sign-in's.
 */
@Composable
internal fun TerminalOpen(tp: TerminalPicture.Open, a: TerminalAround, term: TerminalDoes, modifier: Modifier = Modifier, /** Keys at the end of its first line, where no bar above holds them. */ barKeys: (@Composable RowScope.() -> Unit)? = null) {
    val c = Atlas.colors
    Column(modifier.fillMaxWidth()) {
        if (tp.sizeFrom.isNotBlank() || barKeys != null) Apart(Modifier.padding(horizontal = Metrics.screenEdge).padding(bottom = 4.dp), { Text(tp.sizeFrom, color = c.quiet) }) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (tp.sizeFrom.isNotBlank()) Button(WordsTalkFrame.terminalTakeSize, { term.takeSize() }, kind = ButtonKind.Quiet)
                barKeys?.invoke(this)
            }
        }
        a.query?.let { FindBox(it, a.found, term) }
        Box(Modifier.weight(1f).fillMaxWidth().background(c.commandBox)) {
            val draw = term.surface
            val menu = rememberMenu()
            if (draw != null) Box(Modifier.fillMaxSize().opensMenu(menu, enabled = a.menu)) { draw(Modifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 4.dp)) } else PlainTerminal(tp, term)
            Menu(menu, listOf(
                MenuItem(WordsTalkFrame.menuCopy, { term.copySelected() }, AtlasIcon.Copy, enabled = a.selected),
                MenuItem(WordsTalkPages.paste, { term.pasteHere() }),
                MenuItem(WordsTalkPages.selectAll, { term.selectAll() }),
                MenuItem(WordsWindow.findHint, { term.find(true) }, AtlasIcon.Search),
            ))
        }
        a.keysLine?.let { Text(it, Modifier.fillMaxWidth().testTag(TerminalTags.keys).padding(horizontal = Metrics.screenEdge, vertical = 6.dp), color = c.second) }
        if (a.keysRow) TerminalKeys(term)
    }
    TerminalAsks(a, term)
}

@Composable
private fun FindBox(query: String, found: String?, term: TerminalDoes) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Row(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge).padding(bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        TextInput(query, { term.look(it) }, Modifier.weight(1f).testTag(TerminalTags.find).focusRequester(focus).onPreviewKeyEvent { e ->
            // Enter goes to the match before (upwards, where a terminal's lines have gone), with Shift to the next; Escape closes the box alone.
            when (e.key) {
                Key.Enter, Key.NumPadEnter -> { if (e.type == KeyEventType.KeyDown) term.findStep(if (e.isShiftPressed) 1 else -1); true }
                Key.Escape -> { if (e.type == KeyEventType.KeyDown) term.find(false); true }
                else -> false
            }
        }, placeholder = WordsWindow.findHint, kind = InputKind.Search)
        if (query.isNotEmpty() && found != null) Text(found, color = Atlas.colors.second)
        IconKey(AtlasIcon.ArrowUp, { term.findStep(-1) }, label = WordsTalkFrame.findBefore, enabled = query.isNotEmpty())
        IconKey(AtlasIcon.ArrowDown, { term.findStep(1) }, label = WordsTalkFrame.findNext, enabled = query.isNotEmpty())
        IconKey(AtlasIcon.Close, { term.find(false) }, label = WordsTalkFrame.findClose)
    }
}

/** What is asked over a terminal: before several lines are pasted (TS-29), and before an address is opened, shown whole (TS-28). */
@Composable
internal fun TerminalAsks(a: TerminalAround, term: TerminalDoes) {
    // A question answered keeps its words while its box goes.
    val q = lastOf(a.paste)
    Dialog(a.paste != null, { term.pasteNo() }, title = q?.title) {
        if (q == null) return@Dialog
        Text(q.title, style = Atlas.type.title, heading = true)
        Text(q.says, color = Atlas.colors.second)
        Code(q.first, CodeKind.Command)
        AskedKeys(q.no, q.yes, { term.pasteNo() }, { term.pasteYes() }, null)
    }
    val l = lastOf(a.link)
    Dialog(a.link != null, { term.linkNo() }, title = l?.title) {
        if (l == null) return@Dialog
        Text(l.title, style = Atlas.type.title, heading = true)
        Code(l.address, CodeKind.Path)
        AskedKeys(l.no, l.yes, { term.linkNo() }, { term.linkYes() }, AtlasIcon.External)
    }
}

@Composable
private fun AskedKeys(no: String, yes: String, onNo: () -> Unit, onYes: () -> Unit, icon: AtlasIcon?) = Answers(Modifier.padding(top = 4.dp),
    no = { Button(no, onNo, Modifier.fillMaxWidth()) },
    yes = { Button(yes, onYes, Modifier.fillMaxWidth().testTag(TerminalTags.yes), kind = ButtonKind.Main, icon = icon) })

/** The latest whole screen as text, cells in mono; addresses in it open after the same question as in the chat. */
@Composable
private fun PlainTerminal(tp: TerminalPicture.Open, term: TerminalDoes) {
    val c = Atlas.colors
    val style = codeStyle(CodeKind.Terminal).copy(color = c.words)
    val measurer = rememberTextMeasurer()
    val cell = remember(style) { measurer.measure("M", style).size }
    val linkLooks = TextLinkStyles(SpanStyle(color = c.go, textDecoration = TextDecoration.Underline))
    val text = remember(tp.lines) {
        buildAnnotatedString {
            tp.lines.forEachIndexed { i, line ->
                var at = 0
                for (r in Links.findIn(line)) {
                    append(line.substring(at, r.first))
                    val url = line.substring(r.first, r.last + 1)
                    withLink(LinkAnnotation.Clickable(url, linkLooks) { term.link(url) }) { append(url) }
                    at = r.last + 1
                }
                append(line.substring(at))
                if (i < tp.lines.size - 1) append('\n')
            }
        }
    }
    Box(
        Modifier.fillMaxSize()
            .onSizeChanged { s -> if (cell.width > 0 && cell.height > 0) term.resize(s.width / cell.width, s.height / cell.height) }
            .verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState())
            .padding(8.dp)
            .semantics { contentDescription = tp.lines.joinToString("\n") },
    ) { BasicText(text, style = style, softWrap = false) }
}

/**
 * What a phone's keyboard hasn't got and agents use (Enter and deleting it has): first those that stop and go back, since
 * whoever looks for one is in a hurry, then the arrows, then the rest by the alphabet of their labels.
 */
internal val PhoneKeys = listOf(TerminalPage.Keys.CtrlC, TerminalPage.Keys.CtrlD, TerminalPage.Keys.Escape) +
    listOf(TerminalPage.Keys.Up, TerminalPage.Keys.Down, TerminalPage.Keys.Left, TerminalPage.Keys.Right) +
    listOf(TerminalPage.Keys.ShiftTab, TerminalPage.Keys.Tab)

/** The keys a phone's keyboard lacks, and a line to type. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TerminalKeys(term: TerminalDoes) {
    var line by remember { mutableStateOf("") }
    // The foot keeps off the screen's end as the chat's box does.
    Column(Modifier.fillMaxWidth().testTag(TerminalTags.phoneKeys).padding(top = 6.dp, start = Metrics.screenEdge, end = Metrics.screenEdge, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (k in PhoneKeys) Box(Modifier.semantics(mergeDescendants = true) { contentDescription = WordsTalkFrame.keySpoken(k) }) {
                Button(WordsTalkFrame.keyLabel(k), { term.key(k) }, kind = ButtonKind.Outline)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextInput(line, { line = it }, Modifier.weight(1f), placeholder = WordsTalkFrame.typeHere, code = true)
            IconKey(AtlasIcon.ArrowUp, { term.type(line); term.key(TerminalPage.Keys.Enter); line = "" }, label = WordsTalkFrame.iconSend, lit = line.isNotEmpty())
        }
    }
}
