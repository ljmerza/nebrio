package atlas

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** A key and its value. [code] sets the value in mono (paths, versions, addresses). */
@Immutable
data class FactPair(val key: String, val value: String, val code: Boolean = false, val color: Color? = null)

/** A key and its value on one line; a long value wraps under itself. Read as one: "key, value". */
@Composable
fun Fact(key: String, value: String, modifier: Modifier = Modifier, code: Boolean = false, valueColor: Color? = null) {
    val c = Atlas.colors
    val t = Atlas.type
    Row(modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, verticalAlignment = Alignment.Top) {
        Text(key, style = t.body, color = c.quiet)
        Text(value, Modifier.padding(start = Metrics.factGap).weight(1f), style = if (code) t.code else t.body, color = valueColor ?: c.words)
    }
}

/** Facts one under another, [Metrics.rowGap] apart. */
@Composable
fun FactList(facts: List<FactPair>, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        for (f in facts) Fact(f.key, f.value, code = f.code, valueColor = f.color)
    }
}

/**
 * A row of pairs. By default it wraps between pairs (never inside one); with [oneLine] it is held to one
 * line and scrolls sideways instead, so nothing is cut.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FactRow(facts: List<FactPair>, modifier: Modifier = Modifier, oneLine: Boolean = false) {
    val c = Atlas.colors
    val t = Atlas.type
    val pair: @Composable (FactPair, Boolean) -> Unit = { f, single ->
        Row(Modifier.semantics(mergeDescendants = true) { }, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(f.key, style = t.body, color = c.quiet)
            Text(f.value, if (single) Modifier else Modifier.weight(1f, fill = false), softWrap = !single, style = if (f.code) t.code else t.strong, color = f.color ?: c.words)
        }
    }
    if (oneLine) {
        Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            for (f in facts) pair(f, true)
        }
    } else {
        FlowRow(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for (f in facts) pair(f, false)
        }
    }
}
