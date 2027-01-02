package nebrio.screens.talk

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.BlockBox
import atlas.Button
import atlas.ButtonKind
import atlas.asksMenu
import atlas.Card
import atlas.CodeKind
import atlas.ChangedLines
import atlas.Divider
import atlas.EmptyState
import atlas.FloatLabel
import atlas.Icon
import atlas.MarkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.PromptRow
import atlas.Text
import atlas.codeStyle
import atlas.focusFrame
import atlas.pressable
import atlas.rememberPress
import atlas.scrollbar
import nebrio.home.WordsHome
import nebrio.model.chat.StepState
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.screens.parts.Blocks
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.rows
import nebrio.talk.ChatPicture
import nebrio.talk.ChatRow
import nebrio.talk.ChatState
import nebrio.talk.OutputView
import nebrio.talk.Press
import nebrio.talk.ViewedPicture
import nebrio.talk.WordsTalkFrame

/** Test tags and the like, so tests can find places in the chat. */
object ChatTags {
    const val list = "chat-list"
    const val jump = "chat-jump"
    const val tryAgain = "chat-try-again"
    const val helperBack = "chat-helper-back"
    const val quiet = "chat-quiet"
    fun file(name: String) = "chat-file-$name"
    fun agent(id: String) = "chat-agent-$id"
}

/** How many times a chat row was drawn (composed), for the tests' counts. */
val rowDraws = java.util.concurrent.atomic.AtomicLong()

/**
 * The chat: every row by kind, older pages at the top, the asks and the terminal's
 * menu at the end. It stays put while somebody reads above and follows while they are at the end; what came while away
 * gathers below with a button to the newest; the day and time show while scrolling.
 */
@Composable
internal fun ChatList(
    does: SessionDoes,
    p: ViewedPicture,
    ui: PaneState,
    ownerAsks: Boolean,
    modifier: Modifier = Modifier,
) {
    val chat = p.chat
    val state = rememberLazyListState()
    val actions = remember(does) { MdActions({ does.chat.link(it) }, null, does.chat::copyText) }
    // A sub-agent's conversation is only read: what is asked is answered in the session.
    val asks = if (chat.helper == null) p.asks else nebrio.talk.AsksPicture.None
    val stack = asks.cards.isNotEmpty() || asks.below.isNotEmpty()
    val terminalAsks = asks.menu != null || asks.blocked != null
    val asksCount = asks.cards.size + asks.below.size + (if (terminalAsks) 1 else 0)

    // Whether somebody is at the end is told by their own scrolling alone: as they reach it or leave it, and as they let go.
    // What arrives below, or a list still settling, says nothing.
    val latestChat by rememberUpdatedState(chat)
    LaunchedEffect(state) {
        var scrolled = false
        snapshotFlow { state.isScrollInProgress to !state.canScrollForward }.collect { (moving, atEnd) ->
            if ((moving || scrolled) && atEnd != latestChat.atEnd) does.chat.scrolled(atEnd)
            scrolled = moving
        }
    }
    // The list's last entry, counted as they are put in below: the top, a chat not held, the rows, the terminal's menu, the asks.
    val last by rememberUpdatedState(listOf(chat.state is ChatState.NotHeld && asksCount == 0, terminalAsks, stack).count { it } + chat.rows.size)
    // While they are at the end it stays in view: what comes goes there with the same frame…
    SideEffect { if (chat.atEnd) toEnd(state, last) }
    // …and what grows by itself once it is drawn (a card filling in, words settling, the keyboard opening) with the next.
    LaunchedEffect(state) {
        snapshotFlow { latestChat.atEnd && state.canScrollForward && !state.isScrollInProgress }.collect { behind -> if (behind) toEnd(state, last) }
    }
    // Reaching the top while scrolling asks for the page before.
    val atTop by remember { derivedStateOf { state.firstVisibleItemIndex == 0 && state.layoutInfo.totalItemsCount > 0 } }
    LaunchedEffect(atTop, chat.older.can, chat.olderPress) {
        if (atTop && chat.older.can && chat.olderPress == Press.Idle && state.canScrollForward) does.chat.older()
    }
    // The day and time of what is being looked at, while scrolling.
    val moving = state.isScrollInProgress
    val firstTime by remember(chat.rows) { derivedStateOf { timeAt(chat.rows, state.firstVisibleItemIndex - 1) } }

    Column(modifier.fillMaxWidth()) {
    // The way back from a helper's conversation stays above it, however far it is scrolled.
    chat.helper?.let { h -> HelperBack(h, does) }
    if (chat.helper?.asks == true) Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 8.dp).testTag(AskTags.atSession)) {
        Note(NoteKind.Warning, WordsHome.stateLine(nebrio.home.SessionStateLine.Kind.YoursNow), action = WordsTalkFrame.answerInSession, onAction = { does.chat.closeHelper() })
    }
    // "Last message 3 hours ago": said when the chat opens quiet (the core's words), above the list so it is seen on
    // opening (the list opens at its newest, far from its top).
    chat.quiet?.let { Text(it, Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 4.dp).testTag(ChatTags.quiet), style = Atlas.type.body, color = Atlas.colors.second) }
    Box(Modifier.fillMaxWidth().weight(1f)) {
        when (val st = chat.state) {
            ChatState.Loading -> if (chat.rows.isEmpty() && asksCount == 0) Waiting(WordsTalkFrame.loading)
            is ChatState.Empty -> if (asksCount == 0) Waiting(st.says)
            is ChatState.NotHeld -> Unit // in the list, with its "Try again"
            ChatState.Shown -> Unit
        }
        LazyColumn(
            Modifier.fillMaxSize().testTag(ChatTags.list).scrollbar(state),
            state = state,
            contentPadding = PaddingValues(top = 8.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            item(key = "top", contentType = "top") { Top(does, chat) }
            (chat.state as? ChatState.NotHeld)?.let { st -> if (asksCount == 0) item(key = "not-held", contentType = "not-held") { NotHeld(st.says, chat, does) } }
            items(chat.rows, key = { it.id }, contentType = { it::class.simpleName }) { r -> Row(r, does, actions, ui) }
            asks.blocked?.let { b -> item(key = "blocked-" + b.showingId.value, contentType = "menu") { StuckView(b, does, ui, ownerAsks) } }
            if (asks.blocked == null) asks.menu?.let { m -> item(key = "menu-" + m.showingId.value, contentType = "menu") { MenuCardView(m, does, ui) } }
            if (stack) item(key = "asks", contentType = "asks") { AskStack(p, does, ui) }
        }
        if (moving && firstTime != null) FloatLabel(firstTime!!, Modifier.align(Alignment.TopCenter).padding(top = 8.dp))
        if (!chat.atEnd) {
            Button(
                chat.newWords ?: WordsTalkFrame.goToNewest,
                { does.chat.jumpToEnd() },
                Modifier.align(Alignment.BottomEnd).padding(end = Metrics.screenEdge, bottom = 8.dp).testTag(ChatTags.jump),
                kind = if (chat.newBelow > 0) ButtonKind.Main else ButtonKind.Outline, icon = AtlasIcon.ArrowDown,
            )
        }
    }
    }
}

/** A helper's conversation is being read: what it is, and the way back, pinned above its chat. */
@Composable
private fun HelperBack(h: nebrio.talk.HelperView, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    Row(
        Modifier.fillMaxWidth().background(c.box).padding(horizontal = Metrics.screenEdge, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(h.purpose, style = t.strong)
            if (h.says.isNotBlank()) Text(h.says, style = t.body, color = c.second)
        }
        Button(WordsTalkFrame.backToSession, { does.chat.closeHelper() }, Modifier.testTag(ChatTags.helperBack).widthIn(max = nebrio.screens.parts.Sizes.BackKey), icon = AtlasIcon.Back)
    }
}

/** A chat that couldn't be held: the core's words, and trying again. */
@Composable
private fun NotHeld(says: String, chat: ChatPicture, does: SessionDoes) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        EmptyState(says, icon = null)
        if (chat.tryAgain.can || chat.tryAgainPress == Press.OnItsWay)
            Button(WordsTalkFrame.tryAgain, { does.chat.tryAgain() }, Modifier.testTag(ChatTags.tryAgain), icon = AtlasIcon.Restart,
                enabled = chat.tryAgain.can, busy = chat.tryAgainPress == Press.OnItsWay)
    }
}

/** To the very end, as the list is measured next; not while somebody's finger is on it. */
private fun toEnd(state: LazyListState, last: Int) = Snapshot.withoutReadObservation {
    if (!state.isScrollInProgress) state.requestScrollToItem(last, Below)
}

/** Further down than any entry is tall, so that the list stops at its end; small enough that adding heights to it can't run over. */
private const val Below = 1_000_000

private fun timeAt(rows: List<ChatRow>, index: Int): String? {
    for (i in index.coerceIn(0, (rows.size - 1).coerceAtLeast(0)) downTo 0) {
        val t = when (val r = rows.getOrNull(i)) {
            is ChatRow.Person -> r.time; is ChatRow.Reply -> r.time; is ChatRow.Step -> r.time; is ChatRow.Command -> r.time
            is ChatRow.AfterTurn -> r.time; is ChatRow.Event -> r.time; is ChatRow.Helper -> r.time; is ChatRow.AskRecord -> r.time
            is ChatRow.Chart -> r.time; else -> null
        }
        if (t != null) return t
    }
    return null
}

@Composable
private fun Waiting(says: String) {
    Box(Modifier.fillMaxWidth().padding(Metrics.screenEdge)) { EmptyState(says, icon = null) }
}

/** The top of the chat: a copy not live, a helper being read, older pages. */
@Composable
private fun Top(does: SessionDoes, chat: ChatPicture) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        chat.stale?.let { Note(NoteKind.Warning, it) }
        when (val op = chat.olderPress) {
            Press.OnItsWay -> Button(WordsTalkFrame.showOlder, {}, Modifier.fillMaxWidth(), busy = true)
            is Press.Failed -> Note(NoteKind.Error, op.says, action = WordsTalkFrame.tryAgain, onAction = { does.chat.older() })
            is Press.NotKnown -> Note(NoteKind.Warning, op.says, action = WordsTalkFrame.tryAgain, onAction = { does.chat.older() })
            else -> when {
                chat.older.can -> Button(WordsTalkFrame.showOlder, { does.chat.older() }, Modifier.fillMaxWidth(), kind = ButtonKind.Quiet, icon = AtlasIcon.ArrowUp)
                chat.reachedStart && chat.rows.isNotEmpty() -> Text(WordsTalkFrame.beginning, style = Atlas.type.body, color = c.quiet)
                chat.older.why != null && chat.rows.isNotEmpty() -> Text(chat.older.why!!, color = c.quiet)
            }
        }
    }
}

/** One row of the chat, by kind. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Row(r: ChatRow, does: SessionDoes, actions: MdActions, ui: PaneState) {
    SideEffect { rowDraws.incrementAndGet() }
    val c = Atlas.colors
    val t = Atlas.type
    val words = t.body.copy(fontSize = t.input.fontSize, lineHeight = t.input.lineHeight)
    val hold = Modifier.combinedClickable(remember { MutableInteractionSource() }, null, onClickLabel = null, onLongClickLabel = WordsTalkFrame.menuFor,
        onLongClick = { ui.menuFor = r }, onClick = {})
        // With a mouse and by key what holding does under a finger. The agent's words can be marked, and their own menu copies what is.
        .asksMenu(enabled = Atlas.pointing == atlas.Pointing.Pointer, button = r !is ChatRow.Reply) { ui.menuFor = r }
    when (r) {
        is ChatRow.Person -> Column(Modifier.then(hold).semantics(mergeDescendants = true) { contentDescription = r.spoken }) {
            PromptRow {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(r.text, style = words)
                    // What was sent with it: each a file to open in the viewer where it can be, or why not.
                    if (r.files.isNotEmpty()) for (f in r.files) FileLinkRow(f, does)
                    else for (a in r.attachments) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(AtlasIcon.Attach, tint = c.second, size = 14.dp); Text(a, style = codeStyle(CodeKind.Path), color = c.second)
                    }
                    r.from?.let { Text(it, style = t.body, color = c.quiet) }
                    r.pending?.let { Text(it, style = t.body, color = c.quiet) }
                }
            }
        }
        is ChatRow.Command -> Column(Modifier.then(hold)) {
            PromptRow {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val name = r.line.substringBefore(' ')
                    val rest = r.line.substring(name.length)
                    Row { Text(name, style = codeStyle(CodeKind.Command, strong = true).copy(fontSize = t.input.fontSize), color = c.go); Text(rest, style = codeStyle(CodeKind.Command, big = true)) }
                    r.output?.let { OutputBlock(it) }
                }
            }
        }
        is ChatRow.Reply -> Box(Modifier.then(hold).semantics(mergeDescendants = false) { }) {
            MarkRow(c.words) {
                // A pointer can select the reply's words; under a finger the message menu copies them.
                atlas.MarkToCopy { Column { Blocks(r.blocks, MdActions(actions.link, { i -> does.chat.copyBlock(EntryId(r.id), i) }, actions.copyText)) } }
                if (r.writing) Text(WordsTalkFrame.writing, style = t.body, color = c.quiet)
            }
        }
        // Time in which nothing was said: a rest between the lines, a short stroke with how long it was, quieter than any word of the agent's.
        is ChatRow.Thinking -> Row(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Divider(Modifier.width(28.dp)); Text(r.words, style = t.body, color = c.quiet)
        }
        is ChatRow.Step -> StepView(r, does)
        is ChatRow.Folded -> FoldView(r, does)
        is ChatRow.Chart -> Text(r.fallback, Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), style = t.body, color = c.words)
        is ChatRow.AskRecord -> MarkRow(if (r.open) c.yoursNow else c.resting) {
            // What was asked: a command, a path or an address in the code's font, a question or a plan as words.
            Text(WordsTalkFrame.shown(r.short), style = if (r.code) codeStyle(CodeKind.Command) else t.body, color = c.words)
            Text(r.words, style = t.body, color = if (r.open) c.yoursNow else c.second)
        }
        is ChatRow.Helper -> Box(Modifier.padding(horizontal = Metrics.screenEdge)) { StartedBox(r, does) }
        is ChatRow.Workflow -> Box(Modifier.padding(horizontal = Metrics.screenEdge)) { WorkflowBox(r, does) }
        is ChatRow.AfterTurn -> Text(listOfNotNull(r.took, r.cost).joinToString(" · "), Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 2.dp), style = t.body, color = c.quiet)
        is ChatRow.Event -> Text(r.words, Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 2.dp), style = t.body, color = c.second)
    }
}

@Composable
private fun OutputBlock(o: OutputView) {
    val c = Atlas.colors
    if (o.cutAtStart) Text(listOfNotNull(WordsTalkFrame.outputCut, o.total).joinToString(" · "), style = Atlas.type.body, color = c.quiet)
    Text(o.text, style = codeStyle(CodeKind.Terminal), color = c.second)
}

/** A step: one line when it is plain; a box with its output when it failed, changed a file or printed something. */
@Composable
private fun StepView(r: ChatRow.Step, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val color = when (r.state) {
        StepState.Failed -> c.stop; StepState.Running -> c.yoursNow; StepState.Stopped -> c.resting; else -> c.go
    }
    val plain = r.failure == null && r.output == null && r.file == null
    val sem = Modifier.semantics(mergeDescendants = true) { contentDescription = r.spoken }
    if (plain) {
        MarkRow(color, sem) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(WordsTalkFrame.shown(r.summary), Modifier.weight(1f), style = summaryStyle(r.work))
                r.seconds?.let { Text(it, style = t.body, color = c.quiet) }
            }
            val extra = listOfNotNull(r.read, r.stateWords.takeIf { r.state != StepState.Succeeded })
            if (extra.isNotEmpty()) Text(extra.joinToString(" · "), style = t.body, color = c.second)
        }
        r.opens?.let { f -> Box(Modifier.padding(horizontal = Metrics.screenEdge)) { FileLinkRow(f, does) } }
        return
    }
    Box(Modifier.padding(horizontal = Metrics.screenEdge).then(sem)) {
        BlockBox(outline = if (r.state == StepState.Failed) c.stop else null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("◇", style = t.body, color = c.quiet)
                Text(r.tool, Modifier.weight(1f), style = codeStyle(CodeKind.Id, strong = true), color = c.second)
                r.seconds?.let { Icon(AtlasIcon.Timer, tint = c.quiet, size = 14.dp); Text(it, style = t.body, color = c.quiet) }
            }
            r.file?.let { f ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(f.path, Modifier.weight(1f), style = codeStyle(CodeKind.Path, big = true))
                    Text(f.counts, style = codeStyle(CodeKind.Table), color = c.go)
                }
            } ?: Text(WordsTalkFrame.shown(r.summary), style = summaryStyle(r.work))
            r.output?.let { OutputBlock(it) }
            r.failure?.let { Text(WordsTalkFrame.shown(it), style = t.body, color = c.stop) }
            r.exitCode?.takeIf { it != 0 }?.let { Text(WordsTalkFrame.pickSpoken(WordsTalkFrame.exitCode, it.toString()), style = t.body, color = c.stop) }
            if (r.state != StepState.Succeeded && r.state != StepState.Failed) Text(r.stateWords, style = t.body, color = c.second)
            r.file?.let { f -> if (f.diff.isNotEmpty()) ChangedLines(f.diff.rows()); if (f.cut) Text(WordsTalkFrame.outputCut, style = t.body, color = c.quiet) }
            r.opens?.let { f -> FileLinkRow(f, does) }
        }
    }
}

/**
 * A file named in the chat: pressed, it opens in the app's viewer over this screen. When it can't be opened, the line
 * says why instead, and isn't a press. A screen reader hears its name and that it opens.
 */
@Composable
private fun FileLinkRow(f: nebrio.talk.FileLink, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val icon = if (f.picture) AtlasIcon.Image else AtlasIcon.File
    if (f.offer.can && f.target != null) {
        val (source, press) = rememberPress()
        Row(
            Modifier.heightIn(min = Atlas.target).testTag(ChatTags.file(f.name)).focusFrame(press.focused)
                .pressable(source, press, onClickLabel = WordsHome.open) { does.chat.openFile(f) },
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, tint = c.go, size = 14.dp)
            Text(f.name, style = codeStyle(CodeKind.Path).copy(textDecoration = TextDecoration.Underline), color = c.go)
        }
    } else Column(Modifier.testTag(ChatTags.file(f.name)).semantics(mergeDescendants = true) { }) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, tint = c.second, size = 14.dp); Text(f.name, style = codeStyle(CodeKind.Path), color = c.second)
        }
        f.offer.why?.let { Text(it, style = t.body, color = c.quiet) }
    }
}

/** A run of small steps in one line that opens with a tap. */
@Composable
private fun FoldView(r: ChatRow.Folded, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = Atlas.target)
                .combinedClickable(remember { MutableInteractionSource() }, null, onClickLabel = if (r.open) WordsTalkFrame.closeFold else WordsTalkFrame.openFold) {
                    if (r.open) does.chat.closeFold(EntryId(r.id)) else does.chat.openFold(EntryId(r.id))
                }
                .semantics(mergeDescendants = true) { contentDescription = r.spoken }
                .padding(horizontal = Metrics.screenEdge),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (r.open) AtlasIcon.CaretDown else AtlasIcon.CaretEnd, tint = c.go, size = 14.dp)
            Text(r.counts, Modifier.weight(1f), style = t.input, color = c.second)
            r.seconds?.let { Text(it, style = t.body, color = c.quiet) }
        }
        if (r.open) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { r.steps.forEach { StepView(it, does) } }
    }
}

/** A step's summary: what was run is a command, what was read or changed a path; a helper, a search, a list are words. */
@Composable
private fun summaryStyle(work: nebrio.model.chat.WorkKind) = when (work) {
    nebrio.model.chat.WorkKind.Run -> codeStyle(CodeKind.Command, big = true)
    nebrio.model.chat.WorkKind.Read, nebrio.model.chat.WorkKind.Edit, nebrio.model.chat.WorkKind.Write -> codeStyle(CodeKind.Path, big = true)
    else -> Atlas.type.input
}
