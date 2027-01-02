package nebrio.screens.home


import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import atlas.CodeKind
import atlas.EmptyState
import atlas.Icon
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.StateMark
import atlas.SwitchRow
import atlas.Tag
import atlas.TagStyle
import atlas.Text
import atlas.TopBar
import atlas.codeStyle
import nebrio.home.LogPicture
import nebrio.home.LogStretch
import nebrio.home.ServerPage
import nebrio.home.SwitchLine
import nebrio.home.WordsServers
import nebrio.model.common.ServerKey
import nebrio.screens.manage.CardFold
import nebrio.screens.parts.Question
import nebrio.screens.parts.Sizes

/**
 * A server's own page: how it is, how it is reached, what is
 * wrong, battery, updating, its own debug log, browsing outside projects, its devices, a lost phone, forgetting.
 * When it isn't connected only what the phone kept is shown, with no switches left over.
 */
@Composable
fun ServerPageScreen(h: HomeIn, server: ServerKey, modifier: Modifier = Modifier) {
    val sp by h.pics.servers.collectAsState()
    val frame = h.pics.home.collectAsState().value.frame
    val me = frame.servers.firstOrNull { it.key == server }
    val page = sp.page?.takeIf { it.server == server }
    val c = Atlas.colors
    val ways = LocalHomeWays.current
    Column(modifier.fillMaxSize()) {
        TopBar(title = page?.name ?: me?.name ?: "", subtitle = page?.machine, onBack = { h.does.back() }, endsInKey = false, keys = {
            if (page != null) Row(Modifier.semantics(mergeDescendants = true) { }, verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                StateMark(markOf(me), size = 14.dp, label = "")
                Text(page.state, style = Atlas.type.body, color = c.second)
            }
        })
        if (page == null) return@Column
        LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag("server-page"), contentPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = Metrics.rowGap, bottom = Metrics.screenEdge),
            verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            item(key = "facts") { Facts(page) }
            // Each agent opens its account, where its setup, update and providers are.
            if (page.agents.isNotEmpty()) item(key = "agents") {
                Section(nebrio.words.WordsScreens.Isolated.agents) {
                    for (a in page.agents) atlas.LinkRow(a.name, { h.does.servers.openAgent(server, a.agent) },
                        Modifier.semantics(mergeDescendants = true) { contentDescription = a.spoken }, subtitle = a.line, icon = AtlasIcon.Sizes)
                }
            }
            page.basic?.let { b -> item(key = "basic") { Note(NoteKind.Info, b) } }
            items(page.problems, key = { "p:" + it.key }) { NoticeView(h, Same(it), onServerPage = true) }
            page.nothingWrong?.let { n -> item(key = "fine") { Text(n, color = c.go) } }
            val actions = page.actions
            if (actions.isNotEmpty()) item(key = "actions") {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    actions.forEachIndexed { i, a -> Button(a.label, { actOnPage(h, server, a) }, kind = if (i == 0) ButtonKind.Main else ButtonKind.Outline) }
                }
            }
            // What waits to go on it, and its isolated sessions (the way there is hung in).
            if (page.waiting) item(key = "waiting") { atlas.LinkRow(nebrio.later.WordsLater.title, { h.does.openWaiting(server) }, Modifier.testTag(HomeTags.waiting), icon = AtlasIcon.Timer) }
            if (page.sealed) ways.isolated?.let { open -> item(key = "isolated") { atlas.LinkRow(nebrio.isolated.WordsIsolatedSettings.title, { open(server) }, icon = AtlasIcon.Rack) } }
            ways.settings?.takeIf { ways.hasSettings(server) }?.let { open -> item(key = "settings") { atlas.LinkRow(nebrio.home.WordsServers.serverSettings, { open(server) }, Modifier.testTag(HomeTags.serverSettings), icon = AtlasIcon.Sliders) } }
            // This server's lines of the connection log (the log on the settings side holds every server's).
            page.connectionLog?.let { log -> item(key = "log") { atlas.LinkRow(log, { h.does.servers.openLog(server) }, icon = AtlasIcon.Clock) } }
            page.update?.let { u ->
                item(key = "update") {
                    Section(u.title) {
                        u.switch?.let { Switch(it) { on -> h.does.servers.update(server, on) } }
                        for (l in listOfNotNull(u.cant, u.now, u.last)) Text(l, color = c.second)
                        u.failure?.let { Note(NoteKind.Warning, it) }
                        if (u.whatsNew.can) ways.whatsNew?.let { open -> atlas.LinkRow(nebrio.news.WordsNews.open, { open(server) }, icon = AtlasIcon.Info) }
                    }
                }
            }
            page.serverLog?.let { l ->
                item(key = "server-log") {
                    Section(l.title) {
                        Switch(l.switch) { on -> h.does.servers.serverLog(server, on) }
                        l.ends?.let { Text(it, color = c.second) }
                        Text(l.note, color = c.quiet)
                    }
                }
            }
            page.folders?.let { f ->
                item(key = "folders") {
                    Section(f.title) {
                        for (r in f.rows) Panel {
                            Text(r.folder, style = codeStyle(CodeKind.Path))
                            Text(r.since, color = c.second)
                            Button(f.takeBack, { h.does.servers.takeBack(server, r.folder) }, Modifier.semantics { contentDescription = r.takeBackSpoken }, enabled = r.cant == null && !r.busy)
                            r.cant?.let { Text(it, color = c.quiet) }
                        }
                        Text(f.says, color = c.second)
                    }
                }
            }
            if (page.devices.isNotEmpty() || page.devicesNote != null) item(key = "devices") {
                Section(WordsServers.devicesTitle) {
                    for (d in page.devices) Panel(Modifier.semantics(mergeDescendants = true) { }) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(d.name, Modifier.weight(1f), style = Atlas.type.strong)
                            if (d.thisDevice) Tag(WordsServers.thisDevice, c.go, style = TagStyle.Outline, textStyle = Atlas.type.tag)
                        }
                        Text(d.connection, color = c.second)
                        Text(d.paired, color = c.quiet)
                    }
                    page.devicesNote?.let { Text(it, color = c.second) }
                }
            }
            page.lostPhone?.let { l -> item(key = "lost") { Note(NoteKind.Warning, l) } }
            item(key = "forget") { Button(page.forget, { h.does.servers.confirmForget(server) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash) }
        }
    }
}

@Composable
private fun Facts(page: ServerPage) {
    val c = Atlas.colors
    Panel {
        page.reached?.let { atlas.Fact(WordsServers.howReached, it, code = true) }
        for (l in page.reachedHow) Text(l, style = Atlas.type.body, color = c.second)
        page.lastHeard?.let { Text(it, color = c.yoursNow) }
        page.battery?.let { Text(it) }
    }
}

@Composable
private fun Switch(s: SwitchLine, onChange: (Boolean) -> Unit) {
    SwitchRow(s.label, s.on, onChange, subtitle = s.why, enabled = s.can && !s.busy)
}

/**
 * How each computer was reached, latest first. Over it that nothing in it is secret, with copying beside it, since that is
 * what makes copying safe to press; each stretch of time a panel: whether the computer was reached, from when to when, and why;
 * the single steps folded in it for whoever looks closer; and clearing at the foot, past everything it takes away.
 */
@Composable
fun ConnectionLogPage(h: HomeIn, log: LogPicture, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(modifier.fillMaxSize()) {
        TopBar(title = log.title, onBack = { h.does.servers.closeLog() })
        LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag("connection-log"), contentPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = Metrics.rowGap, bottom = Metrics.screenEdge),
            verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            item(key = "safe") {
                Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                    Text(log.safe, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = c.second)
                    if (log.empty == null) Button(if (log.copied) WordsServers.copied else log.copy, { h.does.servers.copyLog() }, Modifier.fillMaxWidth(), icon = AtlasIcon.Copy)
                }
            }
            log.empty?.let { e -> item(key = "empty") { EmptyState(e, icon = AtlasIcon.Clock) } }
            items(log.stretches, key = { it.key }) { StretchPanel(it) }
            if (log.empty == null) item(key = "clear") {
                Button(log.clear, { h.does.servers.clearLog() }, Modifier.fillMaxWidth().padding(top = Metrics.answersApart), kind = ButtonKind.Danger, icon = AtlasIcon.Trash)
            }
        }
    }
}

/** One stretch: what it was and when, why, and its steps with the time of each. The mark tells the two kinds apart in passing. */
@Composable
private fun StretchPanel(s: LogStretch) {
    val c = Atlas.colors
    val t = Atlas.type
    var open by rememberSaveable(s.key) { mutableStateOf(false) }
    Panel {
        Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = nebrio.manage.WordsCommon.sentences(s.computer, s.title, s.time, s.why) }, horizontalArrangement = Arrangement.spacedBy(Metrics.factGap)) {
            Icon(if (s.connected) AtlasIcon.Link else AtlasIcon.Unlinked, Modifier.padding(top = 2.dp), tint = if (s.connected) c.go else c.yoursNow, size = 16.dp)
            Column(Modifier.weight(1f)) {
                s.computer?.let { Text(it, style = t.body, color = c.quiet) }
                Text(s.title + " " + s.time, style = t.strong)
                Text(s.why, style = t.body, color = c.second)
            }
        }
        CardFold(s.fold, open, { open = it }) {
            for (l in s.lines) Column(Modifier.semantics(mergeDescendants = true) { }) {
                Text(l.at, style = t.body, color = c.quiet)
                Text(l.text, style = t.body, color = c.second)
            }
        }
    }
}

/** The servers' questions (forgetting, clearing the log, browsing outside projects, a server's demand for a yes). */
@Composable
fun ServersAsking(h: HomeIn) {
    val sp by h.pics.servers.collectAsState()
    val a = sp.asking
    Question(a != null, a?.says ?: "", a?.yes ?: "", a?.no ?: "", { h.does.servers.answer(true) }, { h.does.servers.answer(false) },
        command = a?.command, warning = a?.warning)
}
