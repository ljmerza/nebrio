package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Text
import atlas.TopBar
import atlas.scrollbar
import nebrio.manage.Press
import nebrio.manage.WordsCommon
import nebrio.manage.YesQuestion
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Question

/** A page's mind, made once for its place and closed when the place is left for good. */
@Composable
fun <T : AutoCloseable> rememberMind(vararg keys: Any?, make: () -> T): T {
    val m = remember(*keys) { make() }
    DisposableEffect(m) { onDispose { m.close() } }
    return m
}

/**
 * A manage page: the bar, then one lazy column of what the page holds (only what is on screen is drawn), with the
 * screen's edge either side and room for the keyboard.
 */
@Composable
internal fun PageFrame(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    subtitlePath: Boolean = false,
    onBack: (() -> Unit)? = null,
    keys: (@Composable RowScope.() -> Unit)? = null,
    state: LazyListState = rememberLazyListState(),
    above: (@Composable ColumnScope.() -> Unit)? = null,
    below: (@Composable ColumnScope.() -> Unit)? = null,
    content: LazyListScope.() -> Unit,
) {
    Column(modifier.fillMaxSize().imePadding()) {
        TopBar(title = title, subtitle = subtitle, subtitlePath = subtitlePath, onBack = onBack, keys = keys)
        above?.invoke(this)
        // A list at rest at its very top stays there when something new comes in above its first row: such a note says what a
        // press came to, or that the page is old. Left to itself the list holds on to that row, and the note is out of sight.
        SideEffect {
            Snapshot.withoutReadObservation {
                if (!state.isScrollInProgress && state.firstVisibleItemIndex == 0 && state.firstVisibleItemScrollOffset == 0) state.requestScrollToItem(0)
            }
        }
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().scrollbar(state),
            state = state,
            contentPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = Metrics.rowGap, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Metrics.rowGap),
            content = content,
        )
        below?.invoke(this)
    }
}

/**
 * The server's (or the app's own) question for a plain yes ([nebrio.manage.YesQuestion]), asked the one way every
 * screen asks: [Question]; before an agent stops asking, with what it has in its hands here, a line each.
 */
@Composable
internal fun YesDialog(q: YesQuestion?, onYes: () -> Unit, onNo: () -> Unit) {
    Question(
        q != null, q?.title ?: "", q?.yes ?: "", q?.no ?: "", onYes, onNo,
        body = q?.says, command = q?.command, warning = q?.warning,
        more = q?.atStake?.takeIf { it.isNotEmpty() }?.let { lines -> { Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { for (l in lines) Text(l) } } },
    )
}

/** That there is no connection to [server], above what was last known of it. */
internal fun LazyListScope.lastKnown(old: Boolean, server: String) {
    if (old) item("old") { Note(NoteKind.Warning, WordsCommon.notConnected(server)) }
}

/** What a press came to, as an item of a page's list: none while there is nothing to say, so no empty row's space is left. */
internal fun LazyListScope.pressed(p: Press) {
    if (p != Press.Ready && p != Press.OnItsWay) item("press") { PressNote(p) }
}

internal fun Modifier.edge(): Modifier = padding(horizontal = Metrics.screenEdge)
