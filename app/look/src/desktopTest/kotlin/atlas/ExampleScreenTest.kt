package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import atlas.uitest.runComposeUiTest
import androidx.compose.ui.unit.dp
import kotlin.test.Test

/** A whole screen built from the library alone: a list of sessions, with everything it needs. */
@Composable
fun ListOfSessions(onOpen: (String) -> Unit = {}) {
    val c = Atlas.colors
    val t = Atlas.type
    var workingFolded by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    Box(Modifier.fillMaxSize()) {
        AtlasPlate()
        Column(Modifier.fillMaxSize()) {
            PageHead(
                keys = {
                    HeadKey(AtlasIcon.Gauge, {}, "Usage"); HeadKey(AtlasIcon.Filter, {}, "Filter"); HeadKey(AtlasIcon.Sort, {}, "Sort", changed = true)
                    HeadKey(AtlasIcon.Search, {}, "Search"); HeadKey(AtlasIcon.Plus, {}, "New session", tint = c.go)
                },
                end = { HeadWord("All", Mark.Linked, {}, "Computer: all") },
            )
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Metrics.screenEdge),
                verticalArrangement = Arrangement.spacedBy(Metrics.rowGap),
            ) {
                GroupHeading("Needs input", false, {}, count = "1", color = c.yoursNow)
                Card(onClick = { onOpen("Mend the lamp timer") }, onLongClick = { removing = "Mend the lamp timer" }, outline = c.yoursNow) {
                    CardFirstLine("Mend the lamp timer", place = "heron")
                    CommandBox("node --test")
                    NoAndYes("Approve", "Deny")
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Large model / high", Modifier.weight(1f), style = t.code)
                        Text("1m", style = t.code, color = c.quiet)
                        Icon(AtlasIcon.ModeHand, Modifier.padding(start = 6.dp), tint = c.second, size = 16.dp)
                    }
                }
                GroupHeading("Working", workingFolded, { workingFolded = !workingFolded }, count = "1")
                if (!workingFolded) {
                    Card(onClick = { onOpen("Sort the pier names") }) {
                        CardFirstLine("Sort the pier names", place = "heron", age = "now")
                        StateLine(WorkState.Run, "Running the tests, 3 of 7")
                    }
                }
                GroupHeading("Completed", false, {}, count = "1")
                Card(onClick = { onOpen("Harbour log") }) {
                    CardFirstLine("Harbour log", place = "heron", age = "1h ago", unread = true)
                    Text("Wrote 14 pages", color = c.second)
                }
            }
            PageKeys(listOf("Sessions", "History", "Settings"), 0, {})
        }
        Confirm(
            removing != null, "Remove “${removing ?: ""}” from the list?", "Remove", "Cancel",
            onConfirm = { removing = null }, onDismiss = { removing = null },
            body = "What was written in it can still be read in History.",
        )
    }
}

@OptIn(ExperimentalTestApi::class)
class ExampleScreenTest {
    @Test fun drawsTheHomeScreen() {
        renderPng("home", heightDp = 1100) { ListOfSessions() }
    }

    @Test fun homeScreenWorks() = runComposeUiTest {
        var opened = ""
        setContent { Themed { ListOfSessions { opened = it } } }
        onNodeWithText("Sort the pier names").assertExists()
        onNodeWithText("Working").performClick()
        onNodeWithText("Sort the pier names").assertDoesNotExist()
        onNodeWithText("Harbour log").performClick()
        kotlin.test.assertEquals("Harbour log", opened)
    }
}
