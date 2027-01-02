package nebrio.screens.talk
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeKind
import atlas.CommandBox
import atlas.Confirm
import atlas.ContentRow
import atlas.Dialog
import atlas.FactList
import atlas.FactPair
import atlas.InputKind
import atlas.LinkRow
import atlas.Meter
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Segments
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.model.accounts.Caution
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.device.PaneContent
import nebrio.screens.parts.Blocks
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.lastOf
import nebrio.model.wire.MoveAgent.Tell
import nebrio.talk.CautionLine
import nebrio.talk.ChangePart.Change
import nebrio.talk.ChatRow
import nebrio.talk.HelperLine
import nebrio.talk.ModelsView
import nebrio.talk.Offer
import nebrio.talk.Press
import nebrio.talk.SessionPart
import nebrio.talk.ViewedPicture
import nebrio.talk.SidePicture
import nebrio.talk.StopAction
import nebrio.talk.StoppedPicture
import nebrio.talk.MemoryPicture
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages

/** What it stands still for and whether it goes on by itself, above the box. */
@Composable
internal fun StopPanel(s: StoppedPicture, does: SessionDoes) {
    val c = Atlas.colors
    Panel(outline = c.yoursNow) {
        Text(s.title, style = Atlas.type.title, heading = true)
        // Each line only where the title and the lines above haven't said it.
        val said = atlas.saidOnce(listOf(s.title) + s.lines + s.whatFollows).drop(1)
        for (l in said.dropLast(1)) if (l != null) Text(l, color = c.second)
        if (s.whatFollows != null) said.last()?.let { Text(it, style = Atlas.type.strong, color = c.yoursNow) }
        // The way on at the right, to leave it stopped at the left, anything else in rows under both, as in an ask.
        @Composable fun Act(a: StopAction, kind: ButtonKind) = Button(a.label, { does.changes.stopAction(a) }, Modifier.fillMaxWidth(), kind = kind, answer = true,
            busy = s.press == Press.OnItsWay && a.does in setOf(StopAction.Does.Proceed, StopAction.Does.CallOff, StopAction.Does.Arrange))
        val no = s.actions.firstOrNull { it.does == StopAction.Does.CallOff }
        val on = s.actions - setOfNotNull(no)
        if (s.actions.isNotEmpty()) nebrio.screens.parts.Answers(
            no = no?.let { a -> { Act(a, ButtonKind.Outline) } }, yes = on.firstOrNull()?.let { a -> { Act(a, ButtonKind.Main) } },
            more = if (on.size > 1) ({ for (a in on.drop(1)) Act(a, ButtonKind.Outline) }) else null)
        PressNote(s.press)
    }
}

object ChangeTags {
    const val modelSearch = "change-model-search"
    const val starts = "change-starts"
    const val from = "change-from"
    const val goWithout = "change-go-without"
    const val someParts = "message-some-parts"
    fun part(i: Int) = "message-part-$i"
}

/** Which sheet of changes is open. */
enum class ChangeSheet { Rename, Model, Mode, MoveAgent, MoveProvider }

/** What is said of the models there are, and the search where the list is long (the core says when, and what matched). */
@Composable
internal fun ModelsHead(m: ModelsView, search: (String) -> Unit, tag: String) {
    val c = Atlas.colors
    m.says?.let { Text(it, color = c.second) }
    m.note?.let { Text(it, color = c.second) }
    if (m.search) {
        TextInput(m.query, search, Modifier.testTag(tag), placeholder = Words.searchModels(), kind = InputKind.Search)
        m.matches?.let { Text(it, color = c.second) }
    }
}

/** How freely it may act: each way with what it does. One that acts without asking brings up its warning first, every time. [head]: what is said over them. */
@Composable
internal fun FreedomSheet(open: Boolean, ways: List<CautionLine>, can: Boolean, set: (Caution) -> Unit, onDismiss: () -> Unit, head: @Composable () -> Unit = {}) {
    var warned by remember { mutableStateOf<Caution?>(null) }
    Sheet(open, onDismiss, title = WordsTalkFrame.sheetFreedom) {
        SheetTitle(WordsTalkFrame.sheetFreedom)
        head()
        ChoiceGroup {
            for (w in ways) OneOfRow(w.label, w.current, { if (w.warning != null) warned = w.caution else set(w.caution) },
                subtitle = w.does, icon = nebrio.screens.parts.modeIcon(w.caution), iconTint = nebrio.screens.parts.modeTint(w.caution), titleColor = if (w.warning != null) nebrio.screens.parts.modeTint(w.caution) else null, enabled = can)
        }
    }
    val w = ways.firstOrNull { it.caution == warned }
    Confirm(w != null, w?.label ?: "", WordsTalkFrame.confirmWarning, WordsPairing.cancel, { warned = null; w?.let { set(it.caution) } }, { warned = null }, body = w?.warning)
}

/** The sheets each change opens, the server's own questions, and the local "are you sure"s. */
@Composable
internal fun ChangeSheets(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val ch = p.changes
    val h = p.header
    val close = { ui.sheet = null }

    // ---- rename
    var name by remember(ui.sheet == ChangeSheet.Rename) { mutableStateOf(h.pendingName ?: h.name.text) }
    Sheet(ui.sheet == ChangeSheet.Rename, close, title = WordsTalkFrame.sheetRename) {
        SheetTitle(WordsTalkFrame.sheetRename)
        TextInput(name, { name = it }, label = WordsTalkFrame.renameHint)
        PressNote(ch.presses[Change.Rename] ?: Press.Idle)
        Button(WordsHome.save, { does.changes.rename(name); close() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = ch.rename.can && name.isNotBlank())
    }

    // ---- model and effort
    LaunchedEffect(ui.sheet) { if (ui.sheet == ChangeSheet.Model) does.changes.loadModels() }
    Sheet(ui.sheet == ChangeSheet.Model, close, title = WordsTalkFrame.modelEffort) {
        SheetTitle(WordsTalkFrame.modelEffort)
        ch.model.why?.let { Text(it, color = c.second) }
        PressNote(ch.presses[Change.Model] ?: Press.Idle)
        val m = ch.models
        m?.let { ModelsHead(it, does.changes::searchModels, ChangeTags.modelSearch) }
        if (m != null && m.models.isNotEmpty()) {
            Text(WordsTalkFrame.bandModel, style = t.strong)
            ChoiceGroup {
                if (m.query.isBlank()) m.defaultMeans?.let { d -> OneOfRow(d, m.models.none { it.current }, { does.changes.setModel(null) }, enabled = ch.model.can) }
                for (ml in m.models) OneOfRow(ml.label, ml.current, { does.changes.setModel(ml.id) }, subtitle = listOfNotNull(ml.purpose, ml.notes).joinToString(" · ").ifEmpty { null }, enabled = ch.model.can)
            }
            if (m.efforts.isNotEmpty()) {
                Text(WordsTalkFrame.bandEffort, style = t.strong)
                val labels = listOf(WordsTalkFrame.defaultEffort) + m.efforts.map(Words::effort)
                val now = m.efforts.indexOfFirst { Words.effort(it) == h.effort }.let { if (it < 0) 0 else it + 1 }
                Segments(labels, now, { i -> does.changes.setEffort(if (i == 0) null else m.efforts[i - 1]) }, enabled = { ch.model.can })
            }
        }
    }

    // ---- how freely it may act
    FreedomSheet(ui.sheet == ChangeSheet.Mode, ch.cautions, ch.caution.can, does.changes::setCaution, close) {
        ch.caution.why?.let { Text(it, color = c.second) }
        PressNote(ch.presses[Change.Caution] ?: Press.Idle, onRestart = { ui.sheet = null; does.changes.restart() })
    }

    // ---- handing over to the other agent
    var tell by remember(ui.sheet == ChangeSheet.MoveAgent) { mutableStateOf<Tell>(Tell.All) }
    var whichFrom by remember(ui.sheet == ChangeSheet.MoveAgent) { mutableStateOf(false) }
    var model by remember(ui.sheet == ChangeSheet.MoveAgent) { mutableStateOf<String?>(null) }
    var caution by remember(ui.sheet == ChangeSheet.MoveAgent) { mutableStateOf<Caution?>(null) }
    LaunchedEffect(ui.sheet) { if (ui.sheet == ChangeSheet.MoveAgent) does.changes.openHandOver() else does.changes.closeHandOver() }
    Sheet(ui.sheet == ChangeSheet.MoveAgent, close, title = WordsTalkFrame.sheetMoveAgent, wide = true) {
        SheetTitle(WordsTalkFrame.sheetMoveAgent)
        ch.moveAgent.why?.let { Text(it, color = c.second) }
        ch.handOver?.let { mv ->
            Text(Words.tellTitle, style = t.strong)
            ChoiceGroup(Modifier.testTag(ChangeTags.starts)) {
                OneOfRow(Words.tellAll, tell == Tell.All && !whichFrom, { tell = Tell.All; whichFrom = false })
                if (mv.from.isNotEmpty()) OneOfRow(Words.tellFrom, tell is Tell.From || whichFrom, { whichFrom = true })
                OneOfRow(Words.tellNothing, tell == Tell.Nothing && !whichFrom, { tell = Tell.Nothing; whichFrom = false }, subtitle = Words.tellNothingMeans)
            }
            // The messages themselves, the latest first: where they see what they give.
            if (whichFrom || tell is Tell.From) {
                ChoiceGroup(Modifier.testTag(ChangeTags.from)) {
                    for (m in mv.from) OneOfRow(m.words, (tell as? Tell.From)?.entryId == m.entry, { tell = Tell.From(m.entry); whichFrom = false }, Modifier.semantics { contentDescription = m.spoken }, subtitle = m.at)
                }
                mv.older?.let { Text(it, color = c.second) }
            }
            if (whichFrom || tell != Tell.Nothing) Text(Words.tellMeans, color = c.second)
            ModelsHead(mv.models, {}, ChangeTags.modelSearch)
            if (mv.models.models.isNotEmpty()) {
                Text(WordsTalkFrame.bandModel, style = t.strong)
                ChoiceGroup {
                    mv.models.defaultMeans?.let { d -> OneOfRow(d, model == null, { model = null }) }
                    for (ml in mv.models.models) OneOfRow(ml.label, model == ml.id, { model = ml.id }, subtitle = listOfNotNull(ml.purpose, ml.notes).joinToString(" · ").ifEmpty { null })
                }
            }
            Text(WordsTalkFrame.sheetFreedom, style = t.strong)
            ChoiceGroup { for (cu in mv.cautions) OneOfRow(cu.label, if (caution == null) cu.current else caution == cu.caution, { caution = cu.caution }, subtitle = cu.warning ?: cu.does, icon = nebrio.screens.parts.modeIcon(cu.caution), iconTint = nebrio.screens.parts.modeTint(cu.caution)) }
        }
        PressNote(ch.presses[Change.MoveAgent] ?: Press.Idle)
        Button(WordsTalkFrame.moveYes, { does.changes.moveAgent(tell, model, caution); close() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main,
            enabled = ch.moveAgent.can && ch.handOver != null && !whichFrom)
    }

    // ---- moving to another provider
    val moveTitle = if (ch.entries != null) nebrio.manage.WordsRunsOn.moveTitle else WordsTalkFrame.sheetMoveProvider
    Sheet(ui.sheet == ChangeSheet.MoveProvider, close, title = moveTitle) {
        SheetTitle(moveTitle)
        ch.entries?.let { l ->
            if (l.isNotEmpty()) Text(nebrio.manage.WordsRunsOn.moveSays, color = c.second)
            for (e in l) LinkRow(e.name, { does.changes.moveTo(e.entryId); close() }, subtitle = listOfNotNull(e.says, e.offer.why).joinToString(" "), enabled = ch.moveProvider.can && e.offer.can)
        }
        ch.moveProvider.why?.let { Text(it, color = c.second) }
        if (ch.entries == null) for ((id, label) in ch.providers) LinkRow(label, { does.changes.moveProvider(id); close() }, enabled = ch.moveProvider.can)
        PressNote(ch.presses[Change.MoveProvider] ?: Press.Idle, onRestart = { ui.sheet = null; does.changes.restart() })
    }

    // ---- going back: what it would undo, then yes
    val gb = ch.goBackPreview
    Sheet(gb != null, { does.changes.cancelGoBack() }, title = WordsTalkFrame.goBackTitle) {
        if (gb != null) {
            SheetTitle(WordsTalkFrame.goBackTitle)
            gb.undoes?.let { Text(it, color = c.words) }
            PressNote(gb.press)
            nebrio.screens.parts.Answers(
                no = { Button(WordsPairing.cancel, { does.changes.cancelGoBack() }, Modifier.fillMaxWidth()) },
                yes = { Button(WordsTalkFrame.sheetGoBack, { does.changes.goBack() }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = gb.undoes != null, busy = gb.press == Press.OnItsWay) },
            )
        }
    }

    // ---- the server asks for a yes, in its own words; no sends nothing
    ToolServerQuestion(p, does)
    nebrio.screens.parts.AccountAsked(ch.account, { does.changes.chooseAccount(it) }, { does.changes.accountYes(it) }, { does.changes.accountNo() })
    TrustDialog(ch.trust, null, { does.changes.trust(it) }, { does.changes.trustLater() })
    ServerConfirm(ch.confirmation, { does.changes.confirm() }, { does.changes.decline() }, { does.changes.saferInstead(it) })

    // ---- the screen's own "are you sure" before what can't be taken back
    val asked = ui.confirmHere
    val sure = lastOf(asked?.let(sures::get))
    Confirm(asked != null, sure?.title ?: "", sure?.yes ?: "", WordsPairing.cancel, onConfirm = { ui.confirmHere = null; sure?.does?.invoke(does.changes) }, onDismiss = { ui.confirmHere = null }, body = sure?.body)
    val pb = ch.setAside.firstOrNull { it.id == ui.putBack }
    Confirm(pb != null, WordsTalkFrame.putBackTitle, WordsTalkFrame.putBackFile, WordsPairing.cancel, { pb?.let { does.changes.putBack(it.id) }; ui.putBack = null }, { ui.putBack = null },
        body = pb?.let { "${it.path}\n${WordsTalkFrame.putBackBody}" })
}

/** What the screen itself asks before a change that can't be taken back. */
private class Sure(val title: String, val yes: String, val body: String, val does: ChangeDoes.() -> Unit)

private val sures = mapOf(
    Change.Clear to Sure(WordsTalkFrame.clearTitle, WordsTalkFrame.clear, WordsTalkFrame.clearBody) { clear() },
    Change.End to Sure(WordsTalkFrame.endTitle, WordsTalkFrame.endJob, WordsTalkFrame.endBody) { end() },
    Change.TakeOff to Sure(WordsTalkFrame.takeOffTitle, WordsHome.takeOff, WordsTalkFrame.takeOffBody) { takeOff() },
)

/**
 * The server's question before a change, in its own words (the session's changes and the new-session sheet). Before an
 * agent is let off asking it says what that agent has in its hands on this computer, a line each, and the ways to the same
 * work with less at stake stand beside the yes. No sends nothing.
 */
@Composable
internal fun ServerConfirm(cf: nebrio.talk.ConfirmView?, onYes: () -> Unit, onNo: () -> Unit, onSafer: (nebrio.model.common.AtStake.Safer) -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Dialog(cf != null, onNo, title = cf?.says, outline = c.yoursNow) {
        if (cf != null) {
            Text(cf.says, style = t.title, heading = true)
            cf.command?.let { CommandBox(it) }
            cf.stakesTitle?.let { title ->
                Panel(Modifier.testTag(ConfirmTags.stakes)) {
                    Text(title, style = t.strong)
                    for (l in cf.stakes) Text(l)
                }
            }
            cf.warning?.let { Note(NoteKind.Warning, it) }
            for (w in cf.safer) LinkRow(w.label, { onSafer(w.way) }, Modifier.testTag(ConfirmTags.safer(w.way)), subtitle = w.means, icon = AtlasIcon.Shield)
            nebrio.screens.parts.Answers(
                no = { Button(cf.no, onNo, Modifier.fillMaxWidth()) },
                yes = { Button(cf.yes, onYes, Modifier.fillMaxWidth(), kind = ButtonKind.Danger) },
            )
        }
    }
}

/**
 * What can be done with a message, under its exact time: first answering with it, which most open it for, then taking it
 * along (all of it, or the paragraphs that are ticked), and last what changes the conversation.
 */
@Composable
internal fun ForOneMessage(p: ViewedPicture, does: SessionDoes, ui: PaneState, copyOutside: (String) -> Unit) {
    val r = ui.menuFor
    val t = Atlas.type
    val c = Atlas.colors
    var choosing by remember(r) { mutableStateOf(false) }
    var taken by remember(r) { mutableStateOf(emptySet<Int>()) }
    val text = when (r) {
        is ChatRow.Person -> r.text
        is ChatRow.Reply -> nebrio.talk.Md.plainBlocks(r.blocks)
        is ChatRow.Command -> r.line + (r.output?.let { "\n" + it.text } ?: "")
        else -> ""
    }
    val parts = remember(text) { nebrio.talk.Quoting.parts(text) }
    val some = choosing && taken.isNotEmpty()
    val chosen = if (some) parts.filterIndexed { i, _ -> i in taken }.joinToString("\n\n") else text
    val time = when (r) { is ChatRow.Person -> r.time; is ChatRow.Reply -> r.time; is ChatRow.Command -> r.time; else -> null }
    Sheet(r != null, { ui.menuFor = null }, title = WordsTalkFrame.menuFor) {
        if (r != null) {
            SheetTitle(WordsTalkFrame.menuFor)
            time?.let { nebrio.screens.parts.LabelValue(WordsTalkFrame.exactTime, it, valueColor = c.second) }
            if (parts.size > 1) atlas.SwitchRow(WordsTalkFrame.menuSelect, choosing, { choosing = it; taken = emptySet() }, Modifier.testTag(ChangeTags.someParts))
            if (choosing) parts.forEachIndexed { i, one -> atlas.TickRow(one, i in taken, { on -> taken = if (on) taken + i else taken - i }, Modifier.testTag(ChangeTags.part(i))) }
            LinkRow(WordsTalkFrame.quote, {
                ui.typed.outside()
                val j = nebrio.talk.Quoting.into(p.box.text, ui.caret, chosen)
                ui.caret = j.cursor
                does.box.type(j.text); does.box.cursor(nebrio.speaking.TextPlace(j.cursor, j.cursor))
                ui.menuFor = null
            }, icon = AtlasIcon.ListBullets, chevron = false)
            // The core copies a message of the chat whole; a part of one, or one that waits to go and isn't in the chat yet, is copied from here.
            LinkRow(WordsTalkFrame.menuCopy, { if (some || (r as? ChatRow.Person)?.pending != null) copyOutside(chosen) else does.chat.copy(EntryId(r.id)); ui.menuFor = null }, icon = AtlasIcon.Copy, chevron = false)
            if (r is ChatRow.Person && r.pending == null) {
                val o = p.changes.goBack
                if (o.can || o.why != null) LinkRow(WordsTalkFrame.menuGoBack, { does.changes.goBackPreview(EntryId(r.id)); ui.menuFor = null }, icon = AtlasIcon.Restart, subtitle = o.why, enabled = o.can)
            }
        }
    }
}
