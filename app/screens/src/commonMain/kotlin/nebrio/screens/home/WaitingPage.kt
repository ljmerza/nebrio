package nebrio.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.EmptyState
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.QuoteBar
import atlas.Section
import atlas.StateLine
import atlas.Text
import atlas.TopBar
import atlas.WorkState
import atlas.scrollbar
import nebrio.home.WordsAlerts
import nebrio.home.WordsHomeFrame
import nebrio.isolated.WordsIsolated
import nebrio.later.WaitingLine
import nebrio.later.WordsLater
import nebrio.manage.Press
import nebrio.model.common.ServerKey
import nebrio.model.sessions.HangingLine
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.LabelValue
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Question
import nebrio.screens.parts.Said
import nebrio.screens.parts.drawn
import nebrio.talk.Offer

/**
 * Everything that waits to go, of one server or of all: first the line of isolated sessions,
 * which go as places come free, then what is set for a time, in the order it will go. Each says what it is, where, how
 * it stands, and what can be done with it now; what lasts is asked about first. Servers that can't say are named.
 */
@Composable
fun WaitingPage(h: HomeIn, server: ServerKey?, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val mind = remember(server) { h.does.waiting(server) }
    DisposableEffect(mind) { onDispose { mind?.close() } }
    val p = mind?.picture?.collectAsState()?.value
    val parts = h.pics.line.collectAsState().value.filter { server == null || it.server == server }
    val names = h.pics.home.collectAsState().value.frame.servers.associate { it.key to it.name }
    val notes = p?.notes.orEmpty()
    Column(modifier.fillMaxSize()) {
        TopBar(title = WordsLater.title, subtitle = server?.let { names[it] }, onBack = onBack, endsInKey = false)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag("waiting-page").scrollbar(h.ui.waitingList), state = h.ui.waitingList,
            contentPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = Metrics.rowGap, bottom = Metrics.screenEdge),
            verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            items(notes, key = { "note:$it" }) { Note(NoteKind.Info, it) }
            for (l in parts) {
                item(key = "line:" + l.server.value) {
                    Section(WordsIsolated.lineTitle, subtitle = listOfNotNull(l.name.takeIf { server == null && names.size > 1 }, l.places).joinToString(" · ")) { }
                }
                items(l.rows, key = { "l:" + l.server.value + "|" + it.waitId }) { LineEntryView(h, it) }
            }
            val lines = p?.lines.orEmpty()
            if (lines.isNotEmpty() && parts.isNotEmpty()) item(key = "later") { Section(WordsHomeFrame.laterTitle) { } }
            if (mind != null) items(lines, key = { "s:" + it.key }) { LaterRowView(mind, it) }
            // "Nothing" only where the core says it is known; before a first picture, that it is looked for.
            if (parts.isEmpty() && lines.isEmpty()) item(key = "empty") {
                val none = p?.empty
                if (none != null) EmptyState(none, icon = AtlasIcon.Clock)
                else if (notes.isEmpty()) StateLine(WorkState.Run, WordsHomeFrame.askingWhatWaits, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
        }
    }
    val q = p?.question
    Question(q != null, q?.title ?: "", q?.yes ?: "", q?.no ?: "", { mind?.yes() }, { mind?.no() }, body = q?.says, warning = q?.warning,
        more = q?.command?.let { words -> { QuoteBar { Text(words, color = c.second, maxLines = 6) } } })
}

/** As much of the words as four lines of ordinary text hold: twice the lines when the text is twice as large. */
@Composable
private fun quoteLines(): Int = (4 * LocalDensity.current.fontScale).toInt().coerceAtLeast(4)

/** One start in the line: how it stands, the task's own words, for how long and where, and taking it out. Nothing ran yet, so that asks nothing. */
@Composable
private fun LineEntryView(h: HomeIn, e: LineEntry) {
    val c = Atlas.colors
    val t = Atlas.type
    val r = e.row
    val wrong = r.why != null
    Panel(Modifier.testTag("line-row"), outline = if (wrong) c.yoursNow else null) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = r.spoken + ". " + e.about }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(r.state, style = t.strong, color = if (wrong) c.yoursNow else c.second)
            // The task's own words, in the style of a session's, never as a title of the app's (TS-27).
            QuoteBar { Text(r.line.name.text, style = t.body, color = c.words, maxLines = quoteLines()) }
            r.why?.let { Text(it, style = t.body, color = c.yoursNow) }
            Text((listOf(e.about) + r.marks).joinToString(" · "), style = t.body, color = c.second)
        }
        PressNote(r.press)
        val busy = r.press.busy
        if (busy) OnItsWay()
        val opens = r.line.opens is HangingLine.Opens.SessionPage
        // Taken out already: only the server's own word takes the row away, and until then nothing is offered twice.
        val offered = r.remove.drawn && r.press !is Press.Done
        if (opens || offered) Buttons {
            if (opens) Button(WordsLater.open, { h.does.home.open(r) }, kind = ButtonKind.Outline)
            if (offered) Button(r.removeLabel, { h.does.home.removeWaiting(r.server, e.waitId) }, Modifier.testTag("line-out"), ButtonKind.Outline, enabled = r.remove.can && !busy)
        }
        r.remove.why?.let { Text(it, style = t.body, color = c.second) }
    }
}

/** One of the things that can be done with what waits: its words, whether it can be pressed now, and whether it can't be taken back. */
private class Doing(val label: String, val offer: Offer, val gone: Boolean = false, val does: (String) -> Unit)

/** Something set for later (the core's [WaitingLine]): what and where, its words, when it goes, how it stands; what is seldom pressed is folded. */
@Composable
private fun LaterRowView(m: WaitingDoes, l: WaitingLine) {
    val c = Atlas.colors
    val t = Atlas.type
    val quiet = l.mark == WaitingLine.Mark.Paused || l.mark == WaitingLine.Mark.Ended
    var more by remember(l.key) { mutableStateOf(false) }
    val seldom = listOfNotNull(l.last, l.files, l.setBy)
    Panel(Modifier.testTag("later-row"), outline = if (l.mark == WaitingLine.Mark.Stopped) c.yoursNow else null) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = l.spoken }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(listOfNotNull(l.what, l.where.ifBlank { null }, l.computer).joinToString(" · "), style = t.body, color = c.quiet)
            if (l.words.isNotBlank()) QuoteBar { Text(l.words, style = t.body, color = if (quiet) c.second else c.words, maxLines = quoteLines()) }
            // When it goes comes first, then how often; a moment that is only once isn't said twice.
            val once = l.next?.let { it in l.often } == true
            if (!once) l.next?.let { LabelValue(WordsLater.next, it) }
            Text(l.often, style = if (once) t.strong else t.body, color = if (once) c.words else c.second)
            l.nextForYou?.let { Text(it, style = t.body, color = c.second) }
            l.state?.let { Text(it, style = t.strong, color = when (l.mark) { WaitingLine.Mark.Due -> c.go; WaitingLine.Mark.Stopped -> c.yoursNow; else -> c.second }) }
            l.failures?.let { Text(it, style = t.body, color = c.yoursNow) }
            // What was chosen for a session that starts later: it is what a yes was given to, so it is always in sight.
            for (x in l.choices) Text(x, style = t.body, color = c.second)
            if (more) for (x in seldom) Text(x, style = t.body, color = c.quiet)
        }
        PressNote(l.press)
        l.wayOut?.let { Button(WordsLater.wayOut(it), { m.wayOut(l.key) }, Modifier.testTag("later-way-out")) }
        val busy = l.press.busy
        if (busy) OnItsWay()
        // What can't be done is drawn dead with its reason said once; what isn't there for this one isn't drawn at all.
        val first = listOf(Doing(WordsLater.startAgain, l.startAgain, does = m::startAgain), Doing(WordsLater.change, l.change, does = m::change), Doing(l.runNowLabel, l.runNow, does = m::runNow))
            .filter { it.offer.drawn }
        val last = listOf(Doing(WordsLater.pause, l.pause, does = m::pause), Doing(l.removeLabel, l.remove, gone = true, does = m::remove)).filter { it.offer.drawn }
        // Nothing is folded away for the sake of a single button.
        val folds = first.isNotEmpty() || last.size > 1 || seldom.isNotEmpty()
        if (!folds || !busy) Buttons {
            for (d in if (folds && !more) first else first + last) Button(d.label, { d.does(l.key) }, kind = if (d.gone) ButtonKind.Danger else ButtonKind.Outline, enabled = d.offer.can && !busy)
            if (folds) Button(if (more) WordsHomeFrame.fold else WordsHomeFrame.iconMore, { more = !more }, Modifier.testTag("later-more"), ButtonKind.Quiet, icon = if (more) AtlasIcon.CaretDown else AtlasIcon.More)
        }
        (first + last).mapNotNull { it.offer.why }.distinct().forEach { Text(it, style = t.body, color = c.second) }
    }
}

/** A press has gone out and nothing has come back yet. */
@Composable
private fun OnItsWay() = Said { Text(WordsAlerts.onItsWay, style = Atlas.type.strong, color = Atlas.colors.go) }
