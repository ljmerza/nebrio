package nebrio.screens.talk
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.IconKey
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Text
import atlas.codeStyle
import atlas.pressable
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.drawn
import nebrio.talk.PageStatus
import nebrio.talk.Press
import nebrio.talk.SessionPage
import nebrio.talk.ViewedPicture
import nebrio.talk.WordsTalkFrame

private fun status(p: ViewedPicture, page: SessionPage): PageStatus = when (page) {
    SessionPage.Rules -> p.rules.status; SessionPage.ToolServers -> p.toolServers.status
    SessionPage.Background -> p.background.status; SessionPage.Refused -> p.refused.status
}

/**
 * A session's pages are parts of its details, beside those it had: the calls refused while nobody looked, the commands left
 * in the background, the MCP servers, the rules in force. The core reads each page only while it is open
 * ([nebrio.talk.PagePart]), so this keeps the details and the pages together: one opened from elsewhere (Home's
 * card menu, a card's line about refused calls) opens the details on its part; the part shown is the one page open; the
 * others, and all of them once the details close or the screen goes, are put away.
 */
@Composable
internal fun PagesFollow(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val openNow = SessionPage.entries.filter { status(p, it).open }.toSet()
    val shown = if (ui.details) ui.detailsPart.pages else emptyList()
    val held = remember(does) { Held() }
    LaunchedEffect(openNow, shown) {
        val newly = openNow - held.before
        held.before = openNow
        // Opened from elsewhere (open and being read already): the details go to it, and it isn't read twice.
        val came = newly.firstOrNull { it !in shown }
        if (came != null) { held.adopted = came; ui.openDetails(DetailsPart.of(came)); return@LaunchedEffect }
        if (held.first || shown != held.lastShown) {
            held.first = false; held.lastShown = shown
            // The picture may still show open a page another pane has just put away, so nothing is decided from it:
            // the part shown is asked for (unless it came from elsewhere) and the others are put away.
            for (page in SessionPage.entries) if (page !in shown && page != held.adopted) does.pagePart(page).close()
            for (page in shown) if (page != held.adopted) does.show(page)
            if (shown.isNotEmpty()) held.adopted = null
        }
    }
    val latest = rememberUpdatedState(does)
    DisposableEffect(does) {
        onDispose { for (page in SessionPage.entries) latest.value.pagePart(page).close() }
    }
}

private class Held {
    var before: Set<SessionPage> = emptySet()
    var adopted: SessionPage? = null
    var lastShown: List<SessionPage> = emptyList()
    var first = true
}

/** Links to the pages that have something to say (the refused calls, what still runs), on the overview. */
@Composable
internal fun PageNotes(p: ViewedPicture, ui: PaneState) {
    val c = Atlas.colors
    for (l in p.pages) if (l.offer.can && l.note != null)
        atlas.LinkRow(l.note!!, { ui.openDetails(DetailsPart.of(l.page)) }, icon = if (l.page == SessionPage.Refused) AtlasIcon.Warning else AtlasIcon.Clock,
            iconTint = if (l.page == SessionPage.Refused) c.yoursNow else c.second)
}

/** One of the core's pages, where it stands in the details. */
@Composable
internal fun PageView(page: SessionPage, p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    // A page this computer can't give (too old): why, and nothing else.
    val link = p.pages.firstOrNull { it.page == page }
    if (link != null && !link.offer.can) { link.offer.why?.let { Note(NoteKind.Info, it) }; return }
    when (page) {
        SessionPage.Rules -> RulesView(p, does)
        SessionPage.ToolServers -> ToolServersView(p, does, ui)
        SessionPage.Background -> BackgroundView(p, does)
        SessionPage.Refused -> RefusedView(p, does)
    }
}

/**
 * How a page stands, as the core says: too old (nothing else), offline (what was read stays), being read, refused,
 * empty, and when it was read with reading it again. [body] is drawn unless the computer is too old.
 */
@Composable
private fun Standing(s: PageStatus, again: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        s.old?.let { Note(NoteKind.Info, it); return@Column }
        s.offline?.let { Note(NoteKind.Warning, it) }
        s.waiting?.let { Said(Modifier.fillMaxWidth()) { Text(it, style = t.body, color = c.second) } }
        s.problem?.let { Note(NoteKind.Error, it) }
        s.empty?.let { Text(it, color = c.second) }
        body()
        nebrio.screens.parts.Apart(start = { Text(s.readAt ?: "", style = t.body, color = c.quiet) }) {
            if (s.again.can || s.problem != null)
                Button(nebrio.talk.WordsTalkPages.readAgain, again, Modifier.testTag(PageTags.again), kind = ButtonKind.Quiet, icon = AtlasIcon.Restart, enabled = s.again.can)
        }
        s.again.why?.takeIf { s.offline == null }?.let { Text(it, style = t.body, color = c.quiet) }
    }
}

@Composable
private fun listColor(list: String, counts: Boolean): Color {
    val c = Atlas.colors
    return when {
        !counts -> c.quiet
        list == nebrio.manage.WordsSetup.ruleList("deny") -> c.stop
        list == nebrio.manage.WordsSetup.ruleList("ask") -> c.yoursNow
        else -> c.go
    }
}

/** The rules in force, the one that wins first, where each comes from; for reading only. */
@Composable
private fun RulesView(p: ViewedPicture, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val r = p.rules
    Standing(r.status, { does.rules.readAgain() }) {
        r.whichWins?.let { Text(it, style = t.body, color = c.second) }
        r.managedOnly?.let { Note(NoteKind.Info, it) }
        r.lookups?.let { Text(it, color = c.second) }
        for (n in r.notRead) Note(NoteKind.Warning, n)
        for (l in r.rules) Column(
            Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = l.spoken },
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(l.list, style = t.body, color = listColor(l.list, l.counts))
                Text(WordsTalkFrame.shown(l.rule), Modifier.weight(1f), style = codeStyle(CodeKind.Command, strong = true), color = if (l.counts) c.words else c.quiet)
            }
            Text(l.from, color = c.second)
            l.path?.let { Text(it, style = codeStyle(CodeKind.Path), color = c.quiet) }
            l.wins?.let { Text(it, style = t.body, color = c.quiet) }
            l.why?.let { Text(it, style = t.body, color = c.yoursNow) }
        }
        Text(r.forReading, style = t.body, color = c.quiet)
    }
}

/** The session's MCP servers as they are now, each to connect again. */
@Composable
private fun ToolServersView(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val ts = p.toolServers
    Standing(ts.status, { does.toolServers.readAgain() }) {
        for (s in ts.servers) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = s.spoken }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(s.name, Modifier.weight(1f), style = t.strong)
                    Text(s.state, style = t.body, color = if (s.connected) c.go else c.yoursNow)
                }
                Text(s.offers, style = t.body, color = c.second)
                Text(s.from, style = t.body, color = c.quiet)
            }
            if (s.reconnect.can || s.press == Press.OnItsWay)
                Button(nebrio.talk.WordsTalkPages.reconnect, { does.toolServers.reconnect(s.name) }, Modifier.testTag(PageTags.reconnect(s.name)),
                    icon = AtlasIcon.Restart, enabled = s.reconnect.can, busy = s.press == Press.OnItsWay)
            else s.reconnect.why?.let { Text(it, style = t.body, color = c.quiet) }
            // On or off for this session; the tick beside it says whether new sessions begin so too, before it is turned.
            s.switch?.let { sw ->
                val keep = ui.keepSwitch[s.name] == true
                atlas.SwitchRow(sw.label, sw.on, { on -> does.toolServers.switch(s.name, on, keep) }, Modifier.testTag(PageTags.switch(s.name)), subtitle = sw.turn.why, enabled = sw.turn.can)
                sw.keep?.takeIf { sw.turn.can }?.let { k -> atlas.TickRow(k, keep, { ui.keepSwitch[s.name] = it }, Modifier.testTag(PageTags.keep(s.name))) }
            }
            PressNote(s.press)
        }
    }
}

/** The server's question before an MCP server nobody approved here is turned on; over the details, wherever they stand. */
@Composable
internal fun ToolServerQuestion(p: ViewedPicture, does: SessionDoes) = ServerConfirm(p.toolServers.question, { does.toolServers.yes() }, { does.toolServers.no() }, {})

/** Commands left running in the background: how each stands, looked at and never controlled. */
@Composable
private fun BackgroundView(p: ViewedPicture, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    // Where a computer says what a session waits for, that stands first with the commands among the rest; else its commands alone.
    val a = p.awaited
    if (a != null) Standing(a.status, { does.background.readAgain() }) {
        Text(a.status.title, style = t.title, heading = true)
        a.sentence?.let { w -> Text(w, Modifier.semantics { a.sentenceSpoken?.let { contentDescription = it } }, style = t.strong) }
        for (s in a.sections) {
            s.title?.let { Text(it, style = t.strong, color = c.second, heading = true) }
            for (r in s.rows) key(r.thingId) { Awaits(r, does) }
        }
        a.more?.let { Text(it, color = c.second) }
        a.cantSee?.let { Note(NoteKind.Info, it) }
    }
    else {
        val bg = p.background
        Standing(bg.status, { does.background.readAgain() }) {
            bg.count?.let { Text(it, style = t.strong) }
            for (l in bg.commands) Column(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = l.spoken },
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                // The row speaks for all of it; the box would say the command a second time.
                Box(Modifier.clearAndSetSemantics { }) { atlas.CommandBox(WordsTalkFrame.shown(l.command)) }
                Text(listOf(l.state, l.started).joinToString(" · "), style = t.body, color = when { l.running -> c.go; l.cantTell -> c.yoursNow; else -> c.second })
                l.why?.let { Text(it, color = c.second) }
            }
            Text(bg.outputNotRead, style = t.body, color = c.quiet)
        }
    }
    // The calls of the turn itself, under what goes on beside it.
    val calls = p.runningCalls
    if (calls != null && calls.calls.isNotEmpty()) {
        Text(calls.status.title, style = t.strong, color = c.second, heading = true)
        for (l in calls.calls) key(l.callId) { Calls(l, does) }
        calls.more?.let { Text(it, color = c.second) }
    }
}

/**
 * One thing the session waits for. Over it, in the app's own words, what it is and how it stands, with since when at the
 * end; under that its name and its last words in the look of a session's words, which are never a button, a link or a
 * title and look like none (TS-141); then how far it says it is. A step in for each it stands under. Only what is done
 * has a tick (TS-144). What can be said of it is behind its key, and behind holding it.
 */
@Composable
private fun Awaits(r: nebrio.talk.AwaitedRow, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    var menu by remember { mutableStateOf(false) }
    val color = when (r.how) {
        nebrio.talk.AwaitedRow.How.Runs -> c.go; nebrio.talk.AwaitedRow.How.AsksYou -> c.yoursNow; nebrio.talk.AwaitedRow.How.Badly -> c.stop
        else -> c.second
    }
    val hold = if (r.choices.isEmpty()) null else ({ menu = true })
    Column(Modifier.fillMaxWidth().padding(start = AwaitedStep * minOf(r.depth, AwaitedSteps)).testTag(PageTags.awaited(r.thingId)), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val (source, press) = atlas.rememberPress()
            Column(
                Modifier.weight(1f).then(if (r.goes) Modifier.heightIn(min = Atlas.target).pressable(source, press, onClickLabel = nebrio.home.WordsHome.open, onLongClick = hold, holdLabel = r.choicesLabel) { does.awaited.go(r.thingId) }
                    else if (hold != null) Modifier.pointerInput(r.thingId) { detectTapGestures(onLongPress = { hold() }) } else Modifier)
                    .semantics(mergeDescendants = true) { contentDescription = r.spoken },
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                nebrio.screens.parts.Apart(start = { Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (r.how == nebrio.talk.AwaitedRow.How.Done) atlas.Icon(AtlasIcon.Check, Modifier.testTag(PageTags.awaitedTick), tint = c.second, size = 14.dp)
                    else atlas.StateMark(when (r.how) { nebrio.talk.AwaitedRow.How.Runs -> atlas.Mark.Working; nebrio.talk.AwaitedRow.How.AsksYou -> atlas.Mark.YoursNow; else -> atlas.Mark.Resting }, size = 12.dp, color = color, label = "")
                    Text(listOfNotNull(r.kind, r.state).joinToString(" · "), style = t.body, color = color)
                } }) {
                    r.since?.let { Text(it, style = t.body, color = c.quiet) }
                }
                Text(WordsTalkFrame.shown(r.name), style = codeStyle(CodeKind.Command, strong = true))
                r.last?.let { Text(WordsTalkFrame.shown(it), style = codeStyle(CodeKind.Command), color = c.second) }
                // How long ago is the app's to say, so it doesn't stand in the line of the other's words.
                r.lastAgo?.let { Text(it, style = t.body, color = c.quiet) }
                r.progress?.let { Text(it, style = t.body, color = c.second) }
                r.whyNot?.let { Text(it, style = t.body, color = c.second) }
            }
            if (r.choices.isNotEmpty()) IconKey(AtlasIcon.More, { menu = true }, Modifier.testTag(PageTags.awaitedMenu(r.thingId)), label = r.choicesLabel ?: r.choices.first().label, small = true, bare = true)
        }
        r.share?.let { atlas.HowFarLine(it.toDouble(), spoken = r.progress) }
        // What stands under it is named on the key that folds it, in its own line: the names above keep their width.
        r.folded?.let { f -> Button(r.under ?: "", { does.awaited.fold(r.thingId) }, kind = ButtonKind.Quiet, icon = if (f) AtlasIcon.CaretEnd else AtlasIcon.CaretDown) }
        PressNote(r.press)
        r.stop?.let { StopsCall(it, does) }
    }
    atlas.Sheet(menu, { menu = false }, title = r.choicesLabel ?: r.choices.firstOrNull()?.label) {
        SheetTitle(r.choicesLabel ?: r.choices.firstOrNull()?.label ?: "")
        Text(WordsTalkFrame.shown(r.name), style = codeStyle(CodeKind.Command, strong = true))
        for (k in r.choices) {
            Button(k.label, { menu = false; does.awaited.say(r.thingId, k) }, Modifier.fillMaxWidth(), enabled = k.offer.can && r.press != Press.OnItsWay)
            // What else it holds for stands there whole, before anybody presses.
            k.alike?.let { Text(WordsTalkFrame.shown(it), style = codeStyle(CodeKind.Command), color = c.second) }
            k.offer.why?.let { Text(it, style = t.body, color = c.second) }
        }
    }
}

/** A step in under what started it, as wide as the mark and its gap; after three nobody tells them apart, and the names need the room. */
private val AwaitedStep = 16.dp
private const val AwaitedSteps = 3

/** A call to an MCP server that runs now: the server's and the tool's names as text, how long it runs, and asking for its end. */
@Composable
private fun Calls(l: nebrio.talk.ToolCallLine, does: SessionDoes) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Column(Modifier.semantics(mergeDescendants = true) { contentDescription = l.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(l.name, style = codeStyle(CodeKind.Command, strong = true))
            Text(listOfNotNull(l.ran, l.where, l.helper).joinToString(" · "), style = Atlas.type.body, color = c.second)
        }
        StopsCall(l, does)
    }
}

@Composable
private fun StopsCall(l: nebrio.talk.ToolCallLine, does: SessionDoes) {
    val label = l.stopLabel
    if (label != null && l.stop.drawn) Button(label, { does.awaited.stop(l.callId) }, enabled = l.stop.can, busy = l.press == Press.OnItsWay, kind = ButtonKind.Quiet)
    l.stop.why?.let { Text(it, style = Atlas.type.body, color = Atlas.colors.second) }
    PressNote(l.press)
}

/** Calls refused while nobody looked: the whole call and why, let through or put away. */
@Composable
private fun RefusedView(p: ViewedPicture, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val rf = p.refused
    Standing(rf.status, { does.refused.readAgain() }) {
        Text(rf.keptFor, style = t.body, color = c.second)
        if (rf.calls.isNotEmpty()) Text(rf.letThroughMeans, color = c.second)
        for (l in rf.calls) Panel {
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = l.spoken }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(listOf(l.at, l.tool).joinToString(" · "), style = t.body, color = c.quiet)
                if (l.call.verb.isNotBlank()) Text(l.call.verb, style = t.strong)
            }
            ActionWhole(l.call)
            Text(l.reason, color = c.words)
            Text(l.by, style = t.body, color = c.second)
            PressNote(l.press)
            val busy = l.press == Press.OnItsWay
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (l.putAway.can || l.putAway.why == null)
                    Button(nebrio.talk.WordsTalkPages.putAway, { does.refused.putAway(l.id) }, Modifier.weight(1f).testTag(PageTags.putAway(l.id)), enabled = l.putAway.can && !busy)
                if (l.letThrough.can || l.letThrough.why == null)
                    Button(nebrio.talk.WordsTalkPages.letThrough, { does.refused.letThrough(l.id) }, Modifier.weight(1f).testTag(PageTags.letThrough(l.id)),
                        kind = ButtonKind.Main, enabled = l.letThrough.can, busy = busy)
            }
            listOfNotNull(l.letThrough.why, l.putAway.why).distinct().forEach { Text(it, style = t.body, color = c.quiet) }
        }
    }
}
