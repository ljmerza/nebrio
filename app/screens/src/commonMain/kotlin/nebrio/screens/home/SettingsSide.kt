package nebrio.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.LinkRow
import atlas.Metrics
import atlas.Section
import atlas.StateMark
import atlas.scrollbar
import nebrio.home.WordsHomeFrame
import nebrio.model.device.LastScreen
import nebrio.screens.Surroundings

/** Home's settings side: a page per server, adding one, the connection log; then this app's settings and its debug log. */
@Composable
fun SettingsSide(h: HomeIn, where: Surroundings) {
    val c = Atlas.colors
    val sp by h.pics.servers.collectAsState()
    val frame = h.pics.home.collectAsState().value.frame
    LazyColumn(Modifier.fillMaxSize().runsOut(h.ui.settingsList).testTag("settings-side").scrollbar(h.ui.settingsList), state = h.ui.settingsList, contentPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = Metrics.rowGap, bottom = Metrics.screenEdge),
        verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        item(key = "servers") {
            Section(sp.chooser.title) {
                for (r in sp.chooser.rows) {
                    LinkRow(r.name, { h.does.servers.openPage(r.server) }, Modifier.semantics { contentDescription = r.spoken },
                        // What needs the person goes in the second line: LinkRow's value would squeeze the name at large text.
                        subtitle = listOfNotNull(r.state, r.needs.takeIf { r.needCount > 0 }).joinToString(" · "),
                        trailing = { StateMark(markOf(frame.servers.firstOrNull { it.key == r.server }), size = 12.dp, label = "") })
                }
                LinkRow(sp.chooser.addAnother, { h.does.servers.addAnother() }, icon = AtlasIcon.Plus, iconTint = c.go, chevron = false)
                if (sp.chooser.rows.isNotEmpty()) LinkRow(nebrio.later.WordsLater.title, { h.does.openWaiting(null) }, Modifier.testTag(HomeTags.waiting), icon = AtlasIcon.Timer)
                LinkRow(nebrio.home.WordsServers.connectionLog, { h.does.servers.openLog(null) }, icon = AtlasIcon.Clock)
                sp.keysNote?.let { atlas.Text(it, Modifier.testTag(HomeTags.keysNote), style = Atlas.type.body, color = c.second) }
            }
        }
        item(key = "app") {
            Section(WordsHomeFrame.thisApp) {
                LinkRow(WordsHomeFrame.preferences, { h.does.open(LastScreen.Screen.Settings) }, icon = AtlasIcon.Sliders)
                if (LocalHomeWays.current.swipes) LinkRow(WordsHomeFrame.swipesTitle, { h.ui.sheet.value = HomeUi.Sheet.Swipes }, Modifier.testTag(HomeTags.swipes), icon = AtlasIcon.Forward)
            }
        }
        item(key = "debug-log") { h.debugLog() }
    }
}
