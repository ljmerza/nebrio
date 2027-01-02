package nebrio.screens.home
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.Divider
import atlas.LinkRow
import atlas.OneOf
import atlas.Segments
import atlas.Sheet
import atlas.StateMark
import atlas.Tag
import atlas.TagStyle
import atlas.Text
import nebrio.home.HomePicture
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.screens.parts.BackHold
import nebrio.screens.parts.SheetTitle

/** Home's own sheets: the computers, the filter, the order, the usage, and what the settings have of swipes. */
@Composable
fun HomeSheets(h: HomeIn, p: HomePicture, ui: HomeUi) {
    val open = ui.sheet.value
    val close = { ui.sheet.value = null }
    BackHold(open != null) { close() }
    ServersSheet(h, open == HomeUi.Sheet.Servers, close)
    FilterSheet(h, p, open == HomeUi.Sheet.Filter, close)
    SortSheet(h, p, open == HomeUi.Sheet.Sort, close)
    SwipesSheet(h, p, open == HomeUi.Sheet.Swipes, close)
    UsageSheet(h, open == HomeUi.Sheet.Usage, close)
}

/** Every server with its state and what needs the person there, all of them together, and adding another. */
@Composable
fun ServersSheet(h: HomeIn, visible: Boolean, onDismiss: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    val sp by h.pics.servers.collectAsState()
    val frame = h.pics.home.collectAsState().value.frame
    val ch = sp.chooser
    Sheet(visible, onDismiss, title = ch.title) {
        SheetTitle(ch.title)
        ChoiceGroup {
            ch.all?.let { all ->
                OneOf(ch.allChosen, { h.does.servers.chooseAll(); onDismiss() }, Modifier.semantics { contentDescription = all }) {
                    Text(all, Modifier.weight(1f), style = t.input, color = if (ch.allChosen) c.go else c.words)
                    if (ch.allChosen) atlas.Icon(AtlasIcon.Check, tint = c.go, size = 18.dp)
                }
            }
            for (r in ch.rows) {
                val view = frame.servers.firstOrNull { it.key == r.server }
                OneOf(r.chosen, { h.does.servers.choose(r.server); onDismiss() }, Modifier.semantics(mergeDescendants = true) { contentDescription = r.spoken }) {
                    // The name keeps its whole width; the state goes under it when both don't fit on one line.
                    FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                        Text(r.name, Modifier.padding(end = 12.dp), style = t.input, color = if (r.chosen) c.go else c.words)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (r.needCount > 0) Tag(r.needCount.toString(), c.yoursNow, style = if (r.old) TagStyle.Outline else TagStyle.Filled)
                            StateMark(markOf(view), size = 12.dp, label = "")
                            Text(r.state, style = t.body, color = c.second)
                        }
                    }
                }
            }
        }
        Divider(Modifier.padding(vertical = 4.dp))
        LinkRow(ch.addAnother, { onDismiss(); h.does.servers.addAnother() }, icon = AtlasIcon.Plus, iconTint = c.go, chevron = false)
    }
}

/** What the list is narrowed to, and whether what works under a session stands in it. Each choice holds at once; the foot takes them all back. */
@Composable
private fun FilterSheet(h: HomeIn, p: HomePicture, visible: Boolean, onDismiss: () -> Unit) {
    val a = p.arranging
    Sheet(visible, onDismiss, title = WordsHomeFrame.filterTitle) {
        SheetTitle(WordsHomeFrame.filterTitle)
        for (part in a.filters) {
            Text(part.title, style = Atlas.type.strong, color = Atlas.colors.second)
            atlas.Chips(part.options.map { it.word.label }, part.options.indices.filter { part.options[it].on }.toSet(), { i -> part.options[i].let { h.does.home.filter(it.word, !it.on) } }, least = atlas.Metrics.pickLeast)
        }
        a.hanging?.let { s -> atlas.SwitchRow(s.label, s.on, { h.does.home.hanging(it) }, Modifier.testTag(HomeTags.showUnder), subtitle = s.says) }
        nebrio.screens.parts.Answers(no = { Button(WordsHomeFrame.filterClear, { h.does.home.unfilter() }, Modifier.fillMaxWidth(), enabled = a.filtered, answer = true) },
            yes = { Button(WordsHomeFrame.done, onDismiss, Modifier.fillMaxWidth(), kind = ButtonKind.Main, answer = true) })
    }
}

/** The order of the cards: one press chooses it and is done. */
@Composable
private fun SortSheet(h: HomeIn, p: HomePicture, visible: Boolean, onDismiss: () -> Unit) = Sheet(visible, onDismiss, title = WordsHomeFrame.orderTitle) {
    SheetTitle(WordsHomeFrame.orderTitle)
    ChoiceGroup { for ((o, label) in p.arranging.orders) OneOfRow(label, o == p.arranging.order, { h.does.home.order(o); onDismiss() }) }
}

/** What each swipe over a card does, from the core's choices. */
@Composable
private fun SwipesSheet(h: HomeIn, p: HomePicture, visible: Boolean, onDismiss: () -> Unit) {
    val a = p.arranging
    val left = a.swipeLeft
    val right = a.swipeRight
    val choices = a.swipeChoices
    Sheet(visible, onDismiss, title = WordsHomeFrame.swipesTitle) {
        SheetTitle(WordsHomeFrame.swipeLeft)
        Segments(choices.map { it.label }, choices.indexOfFirst { it.action == left }.takeIf { it >= 0 }, { i -> h.does.home.swipes(choices[i].action, right) }, Modifier.testTag(HomeTags.swipeLeft))
        SheetTitle(WordsHomeFrame.swipeRight)
        Segments(choices.map { it.label }, choices.indexOfFirst { it.action == right }.takeIf { it >= 0 }, { i -> h.does.home.swipes(left, choices[i].action) }, Modifier.testTag(HomeTags.swipeRight))
        Button(WordsHomeFrame.done, onDismiss, Modifier.fillMaxWidth(), kind = ButtonKind.Main, answer = true)
    }
}

/** How much of each limit is used: a block for each agent, and with several computers on screen for each of those, by name. Nothing else stands here. */
@Composable
private fun UsageSheet(h: HomeIn, visible: Boolean, onDismiss: () -> Unit) {
    val frame = h.pics.home.collectAsState().value.frame
    val on = frame.servers.filter { it.onScreen }
    Sheet(visible, onDismiss, title = WordsHomeFrame.whatIsLeft) {
        val blocks = on.map { s -> s to h.pics.usage(s.key).collectAsState().value }.filter { it.second.isNotEmpty() }
        for ((s, l) in blocks) for (b in l) key(s.key.value, b.agent) { AgentUsage(b, if (blocks.size > 1) s.name else null) }
        if (blocks.isEmpty()) Text(WordsHomeFrame.usageNothing, color = Atlas.colors.second)
    }
}

/** One agent's usage: its name and plan on a bar, each limit with its meter, then when each resets. */
@Composable
fun AgentUsage(b: nebrio.manage.UsageBlock, computer: String?, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(modifier.fillMaxWidth().testTag("usage-block").padding(bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth().background(c.track).padding(horizontal = 10.dp, vertical = 7.dp).semantics(mergeDescendants = true) { heading() }, verticalAlignment = Alignment.CenterVertically) {
            Text(listOfNotNull(b.name, computer).joinToString(" · "), Modifier.weight(1f), style = t.title)
            b.plan?.let { Text(it, style = t.body, color = c.second) }
        }
        for (l in b.limits) Column(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = l.spoken }, verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(l.name, Modifier.weight(1f), style = t.input)
                l.day?.let { Text(it, style = t.body, color = c.quiet) }
                Text(l.used, style = t.body, color = c.second)
            }
            atlas.MeterBar(l.percent / 100f)
            l.pace?.let { Text(it, style = t.body, color = if (l.over) c.yoursNow else c.quiet) }
        }
        if (b.limits.any { it.resetsAt != null }) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(nebrio.manage.WordsAccounts.resets, style = t.strong, color = c.second)
            // Each has been said with its limit.
            for (l in b.limits) if (l.resetsAt != null) Row(Modifier.clearAndSetSemantics { }, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(l.name, Modifier.weight(1f), style = t.body)
                Text(listOfNotNull(l.resetsIn, l.resetsAt).joinToString(", "), style = t.body, color = c.second)
            }
        }
        b.note?.let { Text(it, style = t.body, color = c.second) }
    }
}
