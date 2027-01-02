package nebrio.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Durations
import atlas.Icon
import atlas.IconKey
import atlas.Metrics
import atlas.QuoteBar
import atlas.Tag
import atlas.TagStyle
import atlas.Text
import atlas.animateOnClock
import atlas.mix
import atlas.pressable
import atlas.rememberPress
import atlas.saidOnce

/** A notice above the list: urgent ones (they need the person) outlined in amber with a warning, the rest plain. */
@Composable
fun NoticeBox(
    title: String,
    lines: List<String>,
    countdown: String?,
    urgent: Boolean,
    alarm: Boolean,
    spoken: String,
    actions: List<Pair<String, () -> Unit>>,
    modifier: Modifier = Modifier,
    putAwayLabel: String? = null,
    onPutAway: (() -> Unit)? = null,
    /** The lines are the server's own words, not the app's: drawn as a quotation. */
    theirs: Boolean = false,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val tint = when { alarm -> c.stop; urgent -> c.yoursNow; else -> c.second }
    // Put away by its key alone, never by a swipe: a finger that scrolls the list mustn't do it.
    Column(
        modifier.fillMaxWidth()
            .background(c.box)
            .border(1.dp, if (urgent || alarm) c.accentLine(tint) else c.outline)
            .semantics {
                liveRegion = LiveRegionMode.Polite
                if (onPutAway != null && putAwayLabel != null) customActions = listOf(CustomAccessibilityAction(putAwayLabel) { onPutAway(); true })
            }
            .padding(start = Metrics.cardPadX, end = 4.dp, top = 4.dp, bottom = Metrics.cardPadX),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Row(
                Modifier.weight(1f).padding(top = 8.dp).semantics(mergeDescendants = true) { contentDescription = spoken },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.border(1.dp, c.accentLine(tint)).padding(5.dp)) {
                    Icon(if (urgent || alarm) AtlasIcon.Warning else AtlasIcon.Info, tint = tint, size = 16.dp)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(title, style = t.title, color = c.words)
                    // Each line only where the title and the lines above haven't said it.
                    if (theirs) QuoteBar { for (l in lines) Text(l, style = t.body, color = c.words) }
                    else for (l in saidOnce(listOf(title) + lines).drop(1)) if (l != null) Text(l, style = t.body, color = c.second)
                    if (countdown != null) Text(countdown, style = t.body, color = tint)
                }
            }
            if (onPutAway != null && putAwayLabel != null) {
                CloseKey(putAwayLabel, onPutAway)
            } else Box(Modifier.padding(end = 8.dp))
        }
        if (actions.isNotEmpty()) {
            FlowRow(
                Modifier.fillMaxWidth().padding(end = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                actions.forEachIndexed { i, (label, go) ->
                    Button(label, go, kind = if (i == 0) ButtonKind.Main else ButtonKind.Outline)
                }
            }
        }
    }
}

/** The × at the corner of a notice or a banner. */
@Composable
private fun CloseKey(label: String, onPress: () -> Unit) = IconKey(AtlasIcon.Close, onPress, label = label, small = true, bare = true, face = 32.dp, iconSize = 18.dp, tint = Atlas.colors.second)

/**
 * The notices that aren't urgent, folded into one line until opened: the info mark, their titles cut to the line with
 * its end told, and how many there are. One target; a screen reader hears every notice whole and that it opens.
 */
@Composable
fun NoticesLine(titles: List<String>, spoken: String, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    val held by animateOnClock(if (press.pressed) 1f else 0f, Durations.press)
    Row(
        modifier.fillMaxWidth().heightIn(min = Atlas.target)
            .background(c.box.mix(c.boxHeld, held)).border(1.dp, c.outline)
            .pressable(source, press, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = spoken }
            .testTag("notices-folded")
            .padding(horizontal = Metrics.cardPadX, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(AtlasIcon.Info, tint = c.second, size = 16.dp)
        Text(titles.joinToString(" · "), Modifier.weight(1f), style = t.body, color = c.words, maxLines = 1)
        if (titles.size > 1) Tag(titles.size.toString(), c.second, style = TagStyle.Outline)
        Icon(AtlasIcon.CaretEnd, tint = c.second, size = 14.dp)
    }
}

/** The in-app banner: where it comes from, the words, buttons, and close, edged in [color]. Polite; heard once. */
@Composable
fun BannerBox(
    color: Color,
    title: String,
    text: String,
    spoken: String,
    closeLabel: String,
    onOpen: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    buttons: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    Column(
        modifier.fillMaxWidth().background(c.page.mix(c.words, 0.06f)).border(1.dp, c.accentLine(color))
            .padding(start = Metrics.cardPadX, end = 4.dp, top = 4.dp, bottom = Metrics.cardPadX),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Column(
                Modifier.weight(1f).heightIn(min = Atlas.target).pressable(source, press, onClick = onOpen).testTag("banner-open")
                    .semantics(mergeDescendants = true) { contentDescription = spoken; liveRegion = LiveRegionMode.Polite }
                    .padding(top = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(title, style = t.body, color = c.quiet)
                if (text.isNotEmpty()) Text(text, style = t.input, color = c.words)
            }
            CloseKey(closeLabel, onClose)
        }
        if (buttons != null) Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = buttons)
    }
}
