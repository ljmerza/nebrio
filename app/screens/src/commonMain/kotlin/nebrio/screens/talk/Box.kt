package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.ContentRow
import atlas.IconKey
import atlas.InputKind
import atlas.LinkRow
import atlas.MessageBox
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.PromptRow
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import atlas.pressable
import atlas.rememberPress
import atlas.scrollbar
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.later.WordsLater
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsManageFrame
import nebrio.model.sessions.Later
import nebrio.screens.Surroundings
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.Sizes
import nebrio.talk.BoxPicture
import nebrio.talk.OutboxAction
import nebrio.talk.Press
import nebrio.talk.WordsTalkFrame

object BoxTags {
    const val field = "box-field"
    const val send = "box-send"
    const val laterAgain = "box-later-again"
    const val queued = "box-queued"
    fun remove(key: String) = "box-remove-$key"
    const val commands = "box-commands"
    const val later = "box-later"
    const val laterDays = "box-later-days"
    const val laterHours = "box-later-hours"
    const val laterMinutes = "box-later-minutes"
    const val laterSend = "box-later-send"
    fun prompt(id: String) = "box-prompt-$id"
    fun sendPrompt(id: String) = "box-send-prompt-$id"
}

/**
 * Keeps the box's words on the screen while they make their way through the core: what the person typed is shown at
 * once, and words the core puts in by itself (sent, put back, a prompt, a quote) replace them.
 */
internal class Typed {
    var text by mutableStateOf("")
    /** What was typed and the core hasn't said back yet, oldest first. */
    private val mine = ArrayDeque<String>()
    /** The person typed [t]. */
    fun typed(t: String) { text = t; mine.addLast(t) }
    /**
     * The core's words now: taken unless they are an echo of the person's own typing. The core says things back in the
     * order they were typed and may leave some out, so nothing up to an echo is waited for any more.
     */
    fun core(t: String) {
        val echo = mine.indexOf(t)
        if (echo >= 0) repeat(echo + 1) { mine.removeFirst() } else text = t
    }
    /** Something is about to change the words from outside: whatever the core says next is taken. */
    fun outside() { mine.clear() }
}

/** The message box and what sits round it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BoxArea(b: BoxPicture, does: SessionDoes, where: Surroundings, ui: PaneState, now: () -> Long, again: nebrio.talk.Offer,
                     maxAbove: Dp = Dp.Infinity, above: @Composable ColumnScope.() -> Unit = {}) {
    val c = Atlas.colors
    val t = Atlas.type
    val scope = rememberCoroutineScope()
    val typed = ui.typed
    LaunchedEffect(b.text) { typed.core(b.text) }
    val speaking = b.speaking
    val listening = speaking?.speaking == true
    fun send(later: Later? = null) { typed.outside(); does.box.send(later) }
    fun hold() { typed.outside(); does.box.hold() }
    Knock(speaking)
    // While somebody speaks, their words stand in the box after what was there; the core puts the finished ones in.
    LaunchedEffect(listening) { if (!listening) { typed.outside(); typed.core(b.text) } }
    val shown = speaking.over(typed.text)
    val hasSomething = shown.isNotBlank() || b.attachments.isNotEmpty()

    Column(Modifier.fillMaxWidth()) {
        // What is at work and everything said around the box scroll in themselves beyond [maxAbove]: the chat stays
        // readable and the box is always there.
        val aboveScroll = rememberScrollState()
        // What arrives just above the box is what was just done: the scroll keeps its end in view.
        LaunchedEffect(aboveScroll.maxValue) { aboveScroll.scrollTo(aboveScroll.maxValue) }
        Column(Modifier.fillMaxWidth().heightIn(max = maxAbove).verticalScroll(aboveScroll)) {
            above()
            // (What is at work ends 4dp above this: with these 4 the pieces here stand a row's gap apart, as they do above.)
            Column(Modifier.fillMaxWidth().padding(start = Metrics.screenEdge, end = Metrics.screenEdge, top = 4.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                // A side question and its answer, apart from the conversation.
                SideAnswer(b.side, does, titled = true, said = true)
                PressNote(b.side.press)
                for (r in b.returned) Note(NoteKind.Warning, r.says, body = r.text, action = WordsTalkFrame.putBack, onAction = { typed.outside(); does.box.putBack(r.messageId) })
                for (m in b.mine.filter { it.actions.isNotEmpty() }) Panel {
                    Text(m.text, style = t.input)
                    Text(listOfNotNull(m.says, m.later).joinToString(" · "), color = c.second)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (a in m.actions) Button(WordsTalkFrame.outboxAction(a), {
                            when (a) {
                                OutboxAction.Retry, OutboxAction.SendNow -> does.box.retry(m.messageId)
                                OutboxAction.Withdraw -> { typed.outside(); does.box.recall(m.messageId) }
                                OutboxAction.StartNew -> does.box.startNewWith(m.messageId)
                                OutboxAction.SendWhereMoved -> does.box.sendWhereMoved(m.messageId)
                                OutboxAction.Replace -> does.box.replaceTerminalWords(m.messageId)
                                OutboxAction.OpenTerminal -> does.openPane(nebrio.model.device.PaneContent.Terminal)
                            }
                        }, kind = if (a == OutboxAction.Withdraw) ButtonKind.Quiet else ButtonKind.Outline)
                    }
                }
                for (q in b.queue) {
                    val editing = b.editing?.takeIf { it.messageId == q.messageId }
                    if (editing != null) PromptRow(Modifier.fillMaxWidth()) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            TextInput(editing.text, { does.box.editQueued(it) }, label = WordsTalkFrame.change, kind = InputKind.Lines(1, 6))
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Button(WordsPairing.cancel, { does.box.cancelQueued() }, Modifier.weight(1f), kind = ButtonKind.Quiet)
                                Button(WordsHome.save, { does.box.saveQueued() }, Modifier.weight(1f), kind = ButtonKind.Main, busy = q.press == Press.OnItsWay)
                            }
                            PressNote(q.press)
                        }
                    } else {
                        // The words and where they wait, small: it is still to come, and the chat is what is read. Its choices open on a press.
                        val (source, press) = rememberPress()
                        val can = q.change.can || q.remove.can
                        PromptRow(
                            Modifier.fillMaxWidth().testTag(BoxTags.queued).focusPlace(ui)
                                .then(if (can) Modifier.pressable(source, press, onClickLabel = WordsTalkFrame.sheetQueued) { ui.queueMenu = q.messageId } else Modifier)
                                .semantics(mergeDescendants = true) { },
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(q.text, style = t.input)
                                Text(listOfNotNull(q.where, q.change.why.takeIf { !can }).joinToString(" · "), style = t.body, color = c.second)
                                PressNote(q.press)
                            }
                        }
                    }
                }
                b.sweeping?.let { Note(NoteKind.Warning, it, action = WordsPairing.cancel, onAction = { does.box.keepSweeping() }) }
                b.gone?.let { Note(NoteKind.Info, it, action = WordsTalkFrame.startNew, onAction = { typed.outside(); does.box.startNewWithBox() }) }
                if (b.attachments.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (a in b.attachments) {
                        ContentRow(Modifier.weight(1f, fill = false)) {
                            Column(Modifier.weight(1f, fill = false)) {
                                Text(a.name, style = t.strong)
                                Text(listOfNotNull(a.state, a.size).joinToString(" · "), style = t.body, color = if (a.failed) c.stop else c.second)
                            }
                            if (a.failed) IconKey(AtlasIcon.Restart, { does.box.retryAttachment(a.key) }, label = WordsTalkFrame.pickSpoken(WordsTalkFrame.tryAgain, a.name), small = true)
                            // The core takes it away by its key, whatever kind it is.
                            IconKey(AtlasIcon.Close, { does.box.removeAttachment(a.key) }, Modifier.testTag(BoxTags.remove(a.key)), label = "${nebrio.talk.WordsTalkFrame.iconRemoveFile}: ${a.name}", small = true)
                        }
                    }
                }
                PressNote(b.attachPress)
                PressNote(b.sendPress)
                b.waitsForComputer?.let { Text(it, style = t.body, color = c.yoursNow) }
                if (typed.text.isNotBlank()) b.send.why?.let { Text(it, color = c.second) }
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge)) {
            // The `/` list: the commands this folder has, kept and recent first.
            b.commands?.let { cp -> CommandsList(cp, { typed.outside(); does.box.useCommand(it) }) { name, keep -> does.box.keepCommand(name, keep) } }
            SpeakPanel(speaking, does.speaking, Modifier.padding(bottom = 6.dp))
            MessageBox(
                shown, { typed.typed(it); does.box.type(it) }, if (listening) WordsTalkFrame.goAhead else speaking.grey(WordsTalkFrame.writeHere, WordsTalkFrame.sendPicture)!!,
                // Opened for writing: a server that is to listen makes itself ready, so the first words aren't waited for.
                Modifier.testTag(BoxTags.field).onFocusChanged { if (it.hasFocus) does.box.writing() }.tabLeaves().holdsByKey { hold() }.onPreviewKeyEvent { e ->
                    // What Enter does, alone or with Shift or Ctrl (⌘), is the core's one rule. A new line is left to the box,
                    // which puts it where the cursor is.
                    if (e.type != KeyEventType.KeyDown || (e.key != Key.Enter && e.key != Key.NumPadEnter)) return@onPreviewKeyEvent false
                    typed.outside()
                    does.box.enter(e.isShiftPressed, e.isCtrlPressed || e.isMetaPressed)
                },
                leading = {
                    IconKey(AtlasIcon.Attach, { ui.attachSheet = true }, Modifier.focusPlace(ui), label = WordsTalkFrame.more, bare = true, tint = c.second)
                },
                trailing = {
                    // Nothing is sent while somebody still speaks: the words are read through first, and the panel over the box, with its two ends, is in Send's place.
                    // Held, it speaks (or sends later, with something in the box, where the device is set so): there is no other key for that. So on an empty box it is as
                    // alive as any key: not lit, but on the foot of a key to be held, and a short press says what it is there for. It is dim only where nothing could listen either.
                    if (!listening) IconKey(AtlasIcon.ArrowUp, { if (hasSomething) send() else does.box.pressedEmpty() },
                        Modifier.testTag(BoxTags.send).focusPlace(ui).semantics { if (!hasSomething) speaking?.mic?.why?.let { stateDescription = it } }, label = WordsTalkFrame.iconSend, lit = hasSomething,
                        enabled = hasSomething || speaking.canHold, onLongClick = if (speaking != null) ({ hold() }) else null, holdLabel = speaking?.hold, toHold = !hasSomething && speaking.canHold)
                },
                spoken = if (listening) WordsTalkFrame.goAhead else speaking.grey(WordsTalkFrame.writeHere, WordsTalkFrame.iconSend),
                guessed = speaking?.guessed ?: 0, cursor = speaking.placed, onCursor = { ui.caret = it.end; does.box.cursor(it) },
            )
        }
    }

    // ---- the sheets of the box
    Sheet(ui.attachSheet, { ui.attachSheet = false }, title = WordsTalkFrame.more) {
        SheetTitle(WordsTalkFrame.more)
        b.canAttach.why?.let { Text(it, color = c.second) }
        AttachRows(where, b.canAttach.can, does.box::attach) { ui.attachSheet = false }
        LinkRow(WordsTalkFrame.fileOnComputer, { ui.attachSheet = false; does.box.computerFiles.open() }, icon = AtlasIcon.Computer)
        LinkRow(WordsTalkFrame.sheetPrompts, { ui.attachSheet = false; ui.promptsSheet = true }, icon = AtlasIcon.ListBullets, value = b.prompts.size.takeIf { it > 0 }?.toString())
        LinkRow(WordsTalkFrame.sheetAskAside, { ui.attachSheet = false; ui.openDetails(DetailsPart.Side) }, icon = AtlasIcon.Info, subtitle = b.side.offer.why ?: WordsTalkFrame.sideHint, enabled = b.side.offer.can)
        LinkRow(WordsTalkFrame.sheetSendLater, { ui.attachSheet = false; does.box.openLaterChoices() }, icon = AtlasIcon.Calendar, subtitle = b.later.why, enabled = b.later.can && hasSomething)
    }
    WalkSheet(b.walk, does.box.computerFiles)
    Sheet(b.laterChoices, { does.box.closeLaterChoices() }, title = WordsTalkFrame.sheetSendLater) {
        SheetTitle(WordsTalkFrame.sheetSendLater)
        b.later.why?.let { Text(it, color = c.second) }
        val go = { l: Later -> does.box.closeLaterChoices(); send(l) }
        LinkRow(WordsTalkFrame.laterNextRest, { go(Later.NextRest) }, enabled = b.later.can)
        LinkRow(WordsTalkFrame.laterLimitLifts, { go(Later.LimitLifts) }, enabled = b.later.can)
        // Any day and hour (the core's picker): picked on this phone's clock, sent as that moment on the computer's.
        LinkRow(WordsTalkFrame.laterAtTime, { does.box.closeLaterChoices(); does.box.openLater() }, icon = AtlasIcon.Calendar, enabled = b.later.can)
        // Again and again, or further ahead: the form the core has for it, over a server that knows such things.
        if (again.can || again.why != null) LinkRow(listOf(WordsLater.daily, WordsLater.weekdays, WordsLater.chosenDays).joinToString(" · "), { does.box.closeLaterChoices(); does.box.laterAgain() },
            Modifier.testTag(BoxTags.laterAgain), icon = AtlasIcon.Restart, subtitle = again.why, enabled = again.can)
    }
    LaterSheet(b.laterPick, does) { typed.outside() }
    val qm = b.queue.firstOrNull { it.messageId == ui.queueMenu }
    Sheet(qm != null, { ui.queueMenu = null }, title = WordsTalkFrame.sheetQueued) {
        if (qm != null) {
            SheetTitle(WordsTalkFrame.sheetQueued)
            Text(qm.text, style = t.input)
            Text(qm.where, color = c.second)
            if (qm.change.can) LinkRow(WordsTalkFrame.change, { does.box.changeQueued(qm.messageId); ui.queueMenu = null }, icon = AtlasIcon.Edit)
            if (qm.remove.can) LinkRow(WordsAccounts.remove, { typed.outside(); does.box.removeQueued(qm.messageId); ui.queueMenu = null }, icon = AtlasIcon.Trash, titleColor = c.stop)
            qm.change.why?.let { Text(it, color = c.second) }
        }
    }
    PromptsSheet(b, does, ui)
}

/**
 * Sending later at any day and hour (the core's LaterPick): the days, the hours and the minutes side by side, each a
 * list to pick from, what is picked in words, and sending it. It goes at that moment on the computer's clock.
 */
@Composable
private fun LaterSheet(p: nebrio.talk.LaterPick?, does: SessionDoes, beforeSend: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Sheet(p != null, { does.box.closeLater() }, Modifier.testTag(BoxTags.later), title = WordsTalkFrame.laterAtTime) {
        if (p == null) return@Sheet
        SheetTitle(WordsTalkFrame.laterAtTime)
        Said { Text(p.chosen, style = t.strong, color = c.go) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PickList(p.days.map { it.label }, p.days.indexOfFirst { it.index == p.day }, Modifier.weight(2f).testTag(BoxTags.laterDays)) { i ->
                does.box.pickLater(p.days[i].index, p.hour, p.minute)
            }
            PickList(p.hours.map { it.toString().padStart(2, '0') }, p.hours.indexOf(p.hour), Modifier.weight(1f).testTag(BoxTags.laterHours)) { i ->
                does.box.pickLater(p.day, p.hours[i], p.minute)
            }
            PickList(p.minutes.map { it.toString().padStart(2, '0') }, p.minutes.indexOf(p.minute), Modifier.weight(1f).testTag(BoxTags.laterMinutes)) { i ->
                does.box.pickLater(p.day, p.hour, p.minutes[i])
            }
        }
        Text(p.note, color = c.second)
        PressNote(p.press)
        p.send.why?.let { Text(it, color = c.stop) }
        Button(WordsTalkFrame.iconSend, { beforeSend(); does.box.sendLater() }, Modifier.fillMaxWidth().testTag(BoxTags.laterSend),
            kind = ButtonKind.Main, enabled = p.send.can, busy = p.press == Press.OnItsWay)
    }
}

/** One of the later picker's lists: the chosen one in view as it opens. */
@Composable
internal fun PickList(options: List<String>, chosen: Int, modifier: Modifier, /** What the list opens at. */ at: Int = chosen, onPick: (Int) -> Unit) {
    val state = rememberLazyListState((at - 2).coerceAtLeast(0))
    LazyColumn(modifier.heightIn(max = Sizes.PickTall).scrollbar(state).selectableGroup(), state = state) {
        items(options.size) { i -> atlas.OneOfRow(options[i], i == chosen, { onPick(i) }) }
    }
}

/**
 * The kept prompts: each used in the box, sent at once with one press (as a message of its own: what is typed stays),
 * changed (its name and words), or removed; and the box's words kept as a new one.
 */
@Composable
private fun PromptsSheet(b: BoxPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    var editing by remember { mutableStateOf<String?>(null) }
    var title by remember { mutableStateOf("") }
    var words by remember { mutableStateOf("") }
    Sheet(ui.promptsSheet, { ui.promptsSheet = false; editing = null }, title = WordsTalkFrame.sheetPrompts, wide = true) {
        SheetTitle(WordsTalkFrame.sheetPrompts)
        if (b.prompts.isEmpty()) Text(WordsTalkFrame.promptsNone, color = c.second)
        else b.promptSend.why?.let { Text(it, color = c.second) }
        for (pr in b.prompts.sortedBy { it.order }) {
            if (editing == pr.id) Panel(Modifier.testTag(BoxTags.prompt(pr.id))) {
                TextInput(title, { title = it }, label = WordsManageFrame.name)
                TextInput(words, { words = it }, label = WordsTalkFrame.promptWords, kind = InputKind.Lines(2, 8))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(WordsPairing.cancel, { editing = null }, Modifier.weight(1f), kind = ButtonKind.Quiet)
                    Button(WordsHome.save, { does.box.changePrompt(pr.id, title, words); editing = null }, Modifier.weight(1f), kind = ButtonKind.Main, enabled = words.isNotBlank())
                }
            } else Column(Modifier.fillMaxWidth().testTag(BoxTags.prompt(pr.id))) {
                // The words take the whole width; the four keys stand on their own line under them (four fingers' widths
                // beside the words leave a phone about a third of its line for them).
                Text(pr.title, style = t.strong); Text(pr.text, color = c.second, maxLines = 8)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                IconKey(AtlasIcon.Edit, { editing = pr.id; title = pr.title; words = pr.text }, label = WordsTalkFrame.pickSpoken(WordsHomeFrame.iconEdit, pr.title), small = true)
                IconKey(AtlasIcon.Trash, { does.box.removePrompt(pr.id) }, label = WordsTalkFrame.pickSpoken(WordsAccounts.remove, pr.title), small = true, tint = c.stop)
                IconKey(AtlasIcon.ChevronEnd, { ui.typed.outside(); does.box.usePrompt(pr.id); ui.promptsSheet = false }, label = pr.title, small = true)
                IconKey(AtlasIcon.ArrowUp, { does.box.sendPrompt(pr.id); ui.promptsSheet = false }, Modifier.testTag(BoxTags.sendPrompt(pr.id)),
                    label = WordsTalkFrame.pickSpoken(WordsTalkFrame.iconSend, pr.title), small = true, lit = b.promptSend.can, enabled = b.promptSend.can)
                }
            }
        }
        Button(WordsTalkFrame.keepPrompt, { does.box.savePrompt("") }, Modifier.fillMaxWidth(), enabled = ui.typed.text.isNotBlank())
    }
}

/** The `/` list: each command with what it does, where it comes from, and what it needs; used with a press, kept at hand with another. */
@Composable
internal fun CommandsList(cp: nebrio.talk.CommandsPicture, use: (String) -> Unit, keep: ((String, Boolean) -> Unit)?) {
    val c = Atlas.colors
    val t = Atlas.type
    cp.says?.let { Text(it, color = c.second) }
    if (cp.commands.isNotEmpty()) LazyColumn(Modifier.fillMaxWidth().heightIn(max = Sizes.PickTall).testTag(BoxTags.commands), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items(cp.commands, key = { it.name }) { cmd ->
            ContentRow {
                Column(Modifier.weight(1f)) {
                    Text("/" + cmd.name.removePrefix("/") + (cmd.takes?.let { " $it" } ?: ""), style = codeStyle(CodeKind.Command, strong = true), color = c.go)
                    val notes = listOfNotNull(cmd.description, cmd.from, WordsTalkFrame.atTerminalOnly.takeIf { cmd.terminalOnly }, WordsTalkFrame.sweeping.takeIf { cmd.sweeping })
                    if (notes.isNotEmpty()) Text(notes.joinToString(" · "), color = c.second)
                }
                if (keep != null) IconKey(AtlasIcon.Check, { keep(cmd.name, !cmd.kept) }, label = if (cmd.kept) WordsTalkFrame.kept else WordsTalkFrame.keep, lit = cmd.kept, small = true)
                IconKey(AtlasIcon.ChevronEnd, { use(cmd.name) }, label = "/" + cmd.name.removePrefix("/"), small = true)
            }
        }
    }
}
