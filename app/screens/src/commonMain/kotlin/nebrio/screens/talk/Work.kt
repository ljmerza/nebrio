package nebrio.screens.talk
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Divider
import atlas.FactPair
import atlas.FactRow
import atlas.Metrics
import atlas.Sheet
import atlas.Text
import atlas.pressable
import atlas.rememberPress
import nebrio.home.WordsHome
import nebrio.model.common.HelperId
import nebrio.screens.parts.PressNote
import nebrio.talk.ChangePart
import nebrio.talk.Press
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WorkPicture

/**
 * The agent at work, in one row under the band. Two things are asked of it at a glance and stand apart. *What is it on?* is on the left, as wide as it can
 * be, and below it, small, how far its list is and how many work for it. *Shall I let it go on?* is on the right: how long it has been at it, and right above that
 * the key that ends it, for the time is what one weighs before pressing. Who works for it is a number here and a name on the sheet ([WorkSheet]), which a press on the
 * left opens: names are read when one wants to go there, and the talk below keeps the room. An agent that only waits for those it has set to work has nothing
 * in hand itself, so what the first of them is on stands there. While all stands still for the person the thing in hand is drawn paler.
 */
@Composable
internal fun WorkStrip(w: WorkPicture, presses: Map<ChangePart.Change, Press>, does: SessionDoes, ui: PaneState, /** The session says already that its computer can't be reached. */ apart: Boolean = false) {
    val c = Atlas.colors
    val t = Atlas.type
    if (!w.busy) {
        w.background?.let { Text(it, Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 4.dp), style = t.body, color = c.quiet) }
        return
    }
    val lines = if (LocalDensity.current.fontScale > 1.3f) 4 else 2
    // That it waits is said by the band just above: with nothing in hand, what is left to say is how long it had worked.
    val stoodStill = w.turn?.takeIf { w.yoursNow && w.inHand == null }
    val far = listOfNotNull(w.todo?.progress, WordsTalkFrame.workForIt(w.helpers.count { it.running }, w.workflows.size))
    val time = w.turn.takeIf { stoodStill == null }
    Column(Modifier.fillMaxWidth().testTag(WorkTags.strip)) {
        Column(Modifier.padding(horizontal = Metrics.screenEdge)) {
            Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Way(WordsTalkFrame.showWork, (listOf(w.spoken.ifBlank { atWorkWords }) + far).joinToString(", "), { ui.workOpen = true }, Modifier.weight(1f).testTag(WorkTags.opener).focusPlace(ui)) {
                    Text(stoodStill?.let(WordsTalkFrame::afterWork) ?: w.inHand ?: w.saysOfItself ?: w.firstForIt ?: atWorkWords, style = t.strong, color = if (w.yoursNow) c.second else c.words, maxLines = lines, overflow = TextOverflow.Ellipsis)
                    if (far.isNotEmpty() || time != null) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (far.isNotEmpty()) Text(far.joinToString(" · "), Modifier.weight(1f, fill = false).testTag(WorkTags.far), style = t.body, color = c.second)
                        // Heard already with what it is on.
                        time?.let { Text(it, Modifier.clearAndSetSemantics { testTag = WorkTags.time }, style = t.body, color = c.second, maxLines = 1) }
                    }
                }
                if (w.stop.can) Button(WordsTalkFrame.iconStop, { does.changes.stop() }, kind = ButtonKind.Quiet, icon = AtlasIcon.Stop, busy = presses[ChangePart.Change.Stop] == Press.OnItsWay)
            }
            if (!w.stop.can && !apart) w.stop.why?.let { Text(it, Modifier.padding(vertical = 4.dp), color = c.second) }
            presses[ChangePart.Change.Stop]?.takeIf { it != Press.Idle }?.let { PressNote(it) }
        }
        Divider()
    }
}

/** Words that are pressed to get to what they speak of, as tall as a finger needs. */
@Composable
private fun Way(does: String, spoken: String, onClick: () -> Unit, modifier: Modifier, words: @Composable ColumnScope.() -> Unit) {
    val (source, press) = rememberPress()
    Column(
        modifier.heightIn(min = Atlas.target).pressable(source, press, onClickLabel = does, onClick = onClick).semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalArrangement = Arrangement.Center, content = words,
    )
}

/** What the first of those who work for it is on: a workflow before any helper, for it is the larger. */
private val WorkPicture.firstForIt get() = workflows.firstOrNull()?.name?.ifBlank { null } ?: helpers.firstOrNull { it.running }?.let { WordsTalkFrame.shown(it.purpose) }

/** What is at work, whole: the thing in hand in all its words, the step, how much is written, and every helper and workflow, each leading to its own talk. */
@Composable
internal fun WorkSheet(w: WorkPicture, does: SessionDoes, ui: PaneState) {
    // Over: there is nothing more to look at.
    LaunchedEffect(w.busy) { if (!w.busy) ui.workOpen = false }
    val c = Atlas.colors
    val t = Atlas.type
    Sheet(ui.workOpen && w.busy, { ui.workOpen = false }, Modifier.testTag(WorkTags.sheet), title = WordsTalkFrame.workTitle, wide = true) {
        Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            (w.inHand ?: w.saysOfItself)?.let { Text(it, style = t.strong) }
            w.saysOfItself?.takeIf { w.inHand != null }?.let { Text(it, style = t.body, color = c.second) }
            w.doing?.takeIf { WordsTalkFrame.shown(it) != w.inHand }?.let { Text(WordsTalkFrame.shown(it), style = t.body, color = c.second) }
            FactRow(listOfNotNull(
                w.turn?.let { FactPair(WordsTalkFrame.turn, it) },
                w.step?.let { FactPair(WordsTalkFrame.stepFor, it) }, w.written?.let { FactPair(WordsTalkFrame.written, it) },
            ))
            w.todo?.takeIf { it.next.isNotEmpty() }?.let { l ->
                Text(WordsTalkFrame.todo, style = t.strong, heading = true)
                for (n in l.next) Text(WordsTalkFrame.shown(n), style = t.body)
                l.more?.let { Text(it, style = t.body, color = c.second) }
            }
            AgentsSection(nebrio.isolated.WordsIsolated.boardTitle, w.boxes) { o -> ui.workOpen = false; does.openBox(o) }
            if (w.workflows.isNotEmpty()) Text(WordsTalkFrame.workflows, style = t.strong, heading = true)
            for (f in w.workflows) Text(listOf(f.name, f.stage, f.progress).joinToString(" · "), style = t.body, color = c.go)
            w.background?.let { Text(it, style = t.body, color = c.quiet) }
        }
    }
}

private val atWorkWords = WordsHome.stateLine(nebrio.home.SessionStateLine.Kind.Working)
private val WorkPicture.busy get() = working || helpers.isNotEmpty() || workflows.isNotEmpty()
/** The thing in hand: its own list's before the last step. */
private val WorkPicture.inHand get() = if (working) (todo?.now ?: doing)?.let(WordsTalkFrame::shown)?.ifBlank { null } else null
/** The agent's own word for working, or ours. */
private val WorkPicture.saysOfItself get() = word ?: atWorkWords.takeIf { working }
