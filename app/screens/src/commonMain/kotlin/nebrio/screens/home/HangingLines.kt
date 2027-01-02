package nebrio.screens.home

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Card
import atlas.Icon
import atlas.Mark
import atlas.Metrics
import atlas.StateMark
import atlas.Text
import atlas.TreeBox
import atlas.hitBeyond
import atlas.pressable
import atlas.rememberPress
import nebrio.home.AskButtons
import nebrio.home.Hanging
import nebrio.home.HangingFacts
import nebrio.home.HangingRow
import nebrio.home.WordsHanging
import nebrio.home.WordsHomeFrame
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.sessions.HangingLine
import nebrio.screens.parts.YesNo

/**
 * What hangs under a session's card (DESIGN §10.4), as the core pictures it: a small box of its own for each, right under the card and
 * joined to it by the drawn line, a step further in at each level. The tree's sign on the card ([TreeKey]) folds them.
 */
@Composable
fun HangingView(h: HomeIn, server: ServerKey, session: SessionId, hanging: Hanging, modifier: Modifier = Modifier, faded: Boolean = false) {
    if (!hanging.shown || hanging.folded) return
    Column(modifier.fillMaxWidth().alpha(if (faded) FADED else 1f).testTag("hanging-" + session.value)) { HangingRows(h, hanging.rows) }
}

/** The boxes themselves: under a card, or by themselves under the heading of what waits for a place. */
@Composable
fun HangingRows(h: HomeIn, rows: List<HangingRow>) = Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
    rows.forEachIndexed { i, r ->
        // Whether another of each depth follows before the tree comes back further out than that depth.
        val through = (0..r.depth).map { d -> rows.drop(i + 1).takeWhile { it.depth >= d }.any { it.depth == d } }
        TreeBox(through) { HangingBox(h, r) }
    }
}

/** A box's own page: a sub-agent's, a session's, or for what only waits the page of what waits on its server. */
fun openRow(h: HomeIn, r: HangingRow) =
    if (r.line.opens is HangingLine.Opens.LineEntry) h.does.openWaiting(r.server) else h.does.home.open(r)

/** The tree's sign on a card's last line with the number of what runs under it, amber while one of them needs the person; a press folds and unfolds them. */
@Composable
internal fun TreeKey(hanging: Hanging, onToggle: () -> Unit) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val ink = if (hanging.waits > 0) c.yoursNow else c.second
    Row(
        Modifier.hitBeyond().pressable(source, press, onClick = onToggle).testTag("hanging-mark").semantics(mergeDescendants = true) { contentDescription = hanging.spoken }.padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(AtlasIcon.Tree, tint = ink, size = 16.dp)
        Text("${hanging.count}", Modifier.clearAndSetSemantics { testTag = "hanging-count" }, style = Atlas.type.body, color = ink)
        Icon(if (hanging.folded) AtlasIcon.CaretEnd else AtlasIcon.CaretDown, tint = ink, size = 12.dp)
    }
}

/**
 * One box. A sub-agent's is a single line: its mark, its name, how long it has worked. A session's has its name and computer, what an
 * isolated one may reach, and the last line of every card. What needs the person has the amber line and mark and says so: what it asks
 * stands on the card at the top, with the answers. What failed says so. What one works at just now isn't said: a press opens it.
 */
@Composable
private fun HangingBox(h: HomeIn, r: HangingRow) {
    val c = Atlas.colors
    val t = Atlas.type
    val f = r.facts
    val says = r.line.says
    val asks = says == HangingLine.Says.Waiting
    val open = { openRow(h, r) }
    Card(Modifier.alpha(if (r.dimmed) FADED else 1f).testTag("hanging-row").semantics { contentDescription = r.spoken }, onClick = open,
        outline = if (asks || r.why != null) c.yoursNow else if (f.failed) c.stop else null) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (asks && f.kind != HangingFacts.Kind.Agent) StateMark(Mark.YoursNow, size = 10.dp, label = "")
                if (f.kind == HangingFacts.Kind.Agent) StateMark(Mark.Linked, size = 10.dp, color = if (asks) c.yoursNow else if (f.failed) c.stop else c.go, label = "")
                Text(r.line.name.text, Modifier.weight(1f).clearAndSetSemantics { testTag = "hanging-name" }, style = t.title, color = c.words, maxLines = if (f.kind == HangingFacts.Kind.Agent) 1 else 2)
                val end = if (f.failed) WordsHomeFrame.workErr else if (asks) r.state.replaceFirstChar { it.uppercase() } else if (f.kind == HangingFacts.Kind.Agent) f.took else f.computer
                end?.let { Text(it, Modifier.clearAndSetSemantics { testTag = "hanging-says" }, style = t.body, color = if (f.failed) c.stop else if (asks) c.yoursNow else c.quiet) }
            }
            f.reach?.let { IsolatedLine(it, Modifier.clearAndSetSemantics { testTag = "hanging-reach" }) }
            // Only what its place and its colours don't tell: that it waits for a place, is held up, or ended and stands for what is under it.
            if (says == HangingLine.Says.WaitingForPlace || says == HangingLine.Says.Held || says == HangingLine.Says.NotKnown || says == HangingLine.Says.Ended && !f.failed)
                Text(r.state.replaceFirstChar { it.uppercase() }, Modifier.clearAndSetSemantics { testTag = "hanging-state" }, style = t.body, color = c.quiet)
            r.why?.let { Text(it, Modifier.clearAndSetSemantics { testTag = "hanging-why" }, style = t.body, color = c.yoursNow) }
            if (f.kind == HangingFacts.Kind.Session || f.kind == HangingFacts.Kind.Isolated) LastLine(f.model, f.effort, f.ago, f.mode, open, isolated = f.kind == HangingFacts.Kind.Isolated)
        }
    }
}
