/** Sub-agents and isolated sessions as boxes: in the details, in the sheet of what is at work, and in the conversation where one was started. */
package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.BlockBox
import atlas.Button
import atlas.Card
import atlas.Icon
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.StateSquare
import atlas.Text
import atlas.WorkState
import nebrio.home.WordsHome
import nebrio.isolated.BoardLine
import nebrio.isolated.BoardPicture
import nebrio.isolated.WordsIsolated
import nebrio.model.common.HelperId
import nebrio.model.sessions.HangingLine
import nebrio.screens.parts.Said
import nebrio.talk.ChatRow
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WorkflowLine

object AgentTags {
    const val list = "agents-list"
    const val again = "agents-again"
    fun box(key: String) = "agent-box-$key"
    const val shield = "agent-shield"
}

/** Everyone at work for the session, under their two headings; [now] and [started]: who is known to be at work, and which isolated sessions it started, before the computer has told of all. */
@Composable
internal fun AgentsPart(b: BoardPicture?, now: List<BoardLine>, started: List<BoardLine>, workflows: List<WorkflowLine>, does: SessionDoes, onOpen: (HangingLine.Opens) -> Unit) {
    val c = Atlas.colors
    val told = b != null && (b.rows.isNotEmpty() || b.empty != null)
    val agents = if (told) b!!.agents else now
    val listed = if (told) b!!.isolated else emptyList()
    val isolated = listed + started.filter { s -> listed.none { it.key == s.key } }
    Column(Modifier.fillMaxWidth().testTag(AgentTags.list), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        b?.state?.let { st -> if (b.again != null) Note(NoteKind.Error, st) else if (b.asOf != null) Note(NoteKind.Warning, st) else if (agents.isEmpty() && isolated.isEmpty()) Said { Text(st, color = c.second) } }
        b?.again?.let { Button(it, { does.boardAgain() }, Modifier.testTag(AgentTags.again), icon = AtlasIcon.Restart) }
        b?.asOf?.let { Text(it, color = c.quiet) }
        AgentsSection(WordsIsolated.boardTitle, agents, onOpen)
        AgentsSection(WordsIsolated.sessionsTitle, isolated, onOpen)
        WorkflowLines(workflows)
        if (agents.isEmpty() && isolated.isEmpty() && workflows.isEmpty() && b?.state == null) Text(WordsIsolated.boardNone, color = c.second)
        b?.more?.let { Text(it, color = c.quiet) }
    }
}

/** A heading with how many of them are active, and a box for each over the whole width. None: nothing. */
@Composable
internal fun AgentsSection(title: String, lines: List<BoardLine>, onOpen: (HangingLine.Opens) -> Unit) {
    if (lines.isEmpty()) return
    val t = Atlas.type
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, Modifier.weight(1f), style = t.strong, heading = true)
            lines.count { it.active }.takeIf { it > 0 }?.let { Text(WordsIsolated.active(it), style = t.body, color = Atlas.colors.quiet) }
        }
        for (l in lines) AgentBox(l) { l.opens?.let(onOpen) }
    }
}

/** One box: the state as a square in its colour and in words at the end, the name, what it did last, and below, small, all else that is known of it. */
@Composable
internal fun AgentBox(l: BoardLine, onOpen: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Card(onClick = onOpen.takeIf { l.opens != null }, onClickLabel = WordsHome.open, outline = if (l.mark == BoardLine.Mark.YoursNow) c.yoursNow else null,
        modifier = Modifier.fillMaxWidth().heightIn(min = Atlas.target).testTag(AgentTags.box(l.key)).semantics { contentDescription = l.spoken }) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StateSquare(boxState(l.mark))
                Text(l.name?.let(WordsTalkFrame::shown) ?: l.kind, Modifier.weight(1f), style = t.strong, maxLines = if (LocalDensity.current.fontScale > 1.3f) Int.MAX_VALUE else 2)
                Text(l.state.replaceFirstChar { it.uppercase() }, style = t.body, color = if (l.mark == BoardLine.Mark.YoursNow) c.yoursNow else if (l.mark == BoardLine.Mark.Failed) c.stop else c.quiet)
                if (l.isolated) IsolatedShield()
                OpensMark(l.opens != null)
            }
            l.last?.let { Text(WordsTalkFrame.shown(it), style = t.body, color = c.second, maxLines = 2) }
            // A box's heading says what kind it is; here is what differs from box to box.
            val small = listOfNotNull(l.under, l.reach) + (if (l.reach == null) l.marks else l.marks.drop(1)) + listOfNotNull(l.model, l.time, l.use)
            if (small.isNotEmpty()) Text(small.joinToString(" · ") { it.replaceFirstChar(Char::uppercase) }, style = t.body, color = c.quiet)
        }
    }
}

/** The red shield with the line through it, on each isolated session's box: inside its container it asks for nothing. */
@Composable
internal fun IsolatedShield() = Icon(AtlasIcon.ModeShieldOff, Modifier.testTag(AgentTags.shield), tint = Atlas.colors.stop, size = 16.dp)

private fun boxState(m: BoardLine.Mark): WorkState = when (m) {
    BoardLine.Mark.Working -> WorkState.Run
    BoardLine.Mark.YoursNow -> WorkState.Ask
    BoardLine.Mark.Waiting -> WorkState.Wait
    BoardLine.Mark.Failed -> WorkState.Err
    BoardLine.Mark.Stopped -> WorkState.Stopped
    BoardLine.Mark.Done -> WorkState.End
    BoardLine.Mark.NotKnown -> WorkState.Idle
}

/** The workflows at work: each with how far it is. */
@Composable
internal fun WorkflowLines(workflows: List<WorkflowLine>) {
    if (workflows.isEmpty()) return
    Text(WordsTalkFrame.workflows, style = Atlas.type.strong, heading = true)
    for (f in workflows) BlockBox {
        Text(f.name, style = Atlas.type.strong)
        Text(listOf(f.stage, f.progress).filter { it.isNotBlank() }.joinToString(" · "), style = Atlas.type.body, color = Atlas.colors.go)
    }
}

/** Where a sub-agent or an isolated session was started: what kind it is, how long it runs and what it used in one line; its task; what it found. */
@Composable
internal fun StartedBox(r: ChatRow.Helper, does: SessionDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    // One that an isolated session stands for opens that; where none could start there is nothing to open, and it says why.
    val turned = r.turned
    val color = when (r.how) { ChatRow.Helper.How.AsksYou -> c.yoursNow; ChatRow.Helper.How.Failed -> c.stop; ChatRow.Helper.How.Runs -> c.go; ChatRow.Helper.How.Over -> c.quiet }
    Card(onClick = if (turned == null) ({ does.chat.openHelper(HelperId(r.helperId)) }) else turned.session?.let { id -> { does.openRelative(id) } }, onClickLabel = WordsHome.open,
        outline = if (r.how == ChatRow.Helper.How.AsksYou) c.yoursNow else null) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            KindLine(r.kind, color, r.took, r.tokens, r.toolUses, shield = turned != null)
            Text(WordsTalkFrame.shown(r.purpose), style = t.input)
            turned?.let { Text(it.says, style = t.body, color = if (it.session == null) c.yoursNow else c.quiet) }
            // That it is completed what it found tells; every other state is said.
            if (r.report == null || r.how != ChatRow.Helper.How.Over) Text(r.state.replaceFirstChar { it.uppercase() }, style = t.body, color = if (r.how == ChatRow.Helper.How.Failed) c.stop else c.second)
            r.report?.let { Text(WordsTalkFrame.shown(it), style = t.body, color = c.second) }
        }
    }
}

/** The first line of a box in the conversation: the open diamond, the kind, and each of its figures with a small sign. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KindLine(kind: String, color: androidx.compose.ui.graphics.Color, took: String?, tokens: String?, toolUses: String?, shield: Boolean) {
    val t = Atlas.type
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("◇", style = t.body, color = color)
            Text(kind, style = t.strong)
            if (shield) IsolatedShield()
        }
        took?.let { Figure(AtlasIcon.Clock, it, it) }
        tokens?.let { Figure(AtlasIcon.Tokens, it, "$it ${WordsTalkFrame.bandTokens.lowercase()}") }
        toolUses?.let { Figure(AtlasIcon.Tool, it.substringBefore(' '), it) }
    }
}

@Composable
private fun Figure(icon: AtlasIcon, words: String, spoken: String) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
    Icon(icon, tint = Atlas.colors.quiet, size = 13.dp)
    Text(words, Modifier.semantics { contentDescription = spoken }, style = Atlas.type.body, color = Atlas.colors.quiet)
}

/** A workflow in the conversation: its name, how far it is, and a line for each agent in it with its time. */
@Composable
internal fun WorkflowBox(r: ChatRow.Workflow, does: SessionDoes) {
    val c = Atlas.colors
    BlockBox {
        KindLine(WordsIsolated.workflowKind, if (r.agents.isEmpty()) c.quiet else c.go, null, null, null, shield = false)
        Text(r.name, style = Atlas.type.input)
        Text(listOf(r.stage, r.progress).filter { it.isNotBlank() }.joinToString(" — "), style = Atlas.type.body, color = c.second)
        // Its agents at work, each opening its own conversation as a sub-agent does.
        for (a in r.agents) atlas.Nested(lineBelow = a != r.agents.last(), gapAbove = 0.dp) {
            atlas.LinkRow(WordsTalkFrame.shown(a.purpose), { does.chat.openHelper(HelperId(a.helperId)) }, Modifier.testTag(ChatTags.agent(a.helperId)), value = a.took ?: a.state)
        }
    }
}

/** At a row's end: the arrow of one that opens, or its room, so that what stands before it ends on one line down the page. */
@Composable
internal fun OpensMark(opens: Boolean) =
    if (opens) Icon(AtlasIcon.ChevronEnd, tint = Atlas.colors.quiet, size = 14.dp) else androidx.compose.foundation.layout.Spacer(Modifier.width(14.dp))
