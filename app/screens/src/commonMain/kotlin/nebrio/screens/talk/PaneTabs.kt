package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.AtlasIcon
import atlas.IconKey
import atlas.Metrics
import atlas.TabStrip
import nebrio.window.PaneOffer
import nebrio.window.WordsWindow

/** Over the pane beside a session: what it can show, as the core offers it, and closing it. */
@Composable
internal fun PaneTabs(panes: List<PaneOffer>, does: SessionDoes, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().padding(start = Metrics.screenEdge, end = 4.dp, top = 4.dp).testTag("pane-tabs"), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        TabStrip(panes.map { it.label }, panes.indexOfFirst { it.open }.takeIf { it >= 0 }, { i -> if (!panes[i].open) does.openPane(panes[i].pane) }, Modifier.weight(1f))
        IconKey(AtlasIcon.Close, { does.closePane() }, label = WordsWindow.closePane)
    }
}
