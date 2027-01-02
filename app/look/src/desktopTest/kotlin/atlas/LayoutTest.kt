package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * At 320, 360 and 600dp wide, text at 85, 100 and 200%, in each font, with very long words:
 * nothing overlaps, nothing is cut that the caller didn't ask to cut, and nothing pressable is smaller than its target.
 */
@OptIn(ExperimentalTestApi::class)
class LayoutTest {
    private val long = "a-folder-whose-name-is-far-too-long-for-one-line-at-any-text-size"

    @Composable
    private fun Stress() {
        Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            TopBar(title = "Moor the spare boats and $long", subtitle = "tideline on heron", onBack = {}, keys = {
                IconKey(AtlasIcon.Search, {}); IconKey(AtlasIcon.Sort, {}, lit = true, point = true); IconKey(AtlasIcon.Gauge, {}, small = true, label = "Small")
            })
            StatusBand { StateTag(WorkState.Ask); BandFact(null, "Needs input"); BandDivider(); BandFact("Context", "71%"); BandFact("Branch", long) }
            Heading("Ended", count = "4")
            GroupHeading("Needs input from $long", false, {}, count = "12")
            Card(onClick = {}, outline = Atlas.colors.yoursNow) {
                CardFirstLine(CutOnPurpose, place = "heron", age = "3m", unread = true, cutTitle = true)
                CardFirstLine("Wrapped title $long", place = "heron", age = "1h")
                StateLine(WorkState.Run, "Under way on $long", detail = "command")
                CommandBox("node tides.js --port $long")
                NoAndYes("Always allow for $long", "Deny")
                FactRow(listOf(FactPair("Large model", "medium"), FactPair("path", long, code = true), FactPair("age", "3m")))
            }
            Panel {
                Fact("Address", "https://$long.example.internal:6327", code = true)
                Button("Forget $long", {}, kind = ButtonKind.Danger)
            }
            Section("Display $long", trailing = "2 settings", subtitle = "How the words look $long") {
                LinkRow("Text size $long", {}, value = "Small", subtitle = long, icon = AtlasIcon.Computer)
                SwitchRow("Ring at low water $long", true, {}, subtitle = long)
                TickRow("Answers $long", false, {})
                ChoiceGroup {
                    OneOfRow("What fits $long", true, {}, subtitle = long, icon = AtlasIcon.ModeHand)
                    OneOf(false, {}) { Text(long, Modifier.weight(1f)) }
                }
            }
            Segments(listOf("Small", "Medium", "Large", long), 0, {})
            Tabs(listOf("At a glance", "What it may do", "Agents", "MCP servers", "Commands"), 1, {})
            Chips(listOf("New reply", "Needs input", long), setOf(0), {})
            Note(NoteKind.Warning, "heron is offline $long", body = long, action = "Try again", onAction = {}, onDismiss = {})
            EmptyState("Nothing ended yet", body = long, action = "New session", onAction = {})
            TextInput(long, {}, label = "Name $long", help = long)
            TextInput("", {}, placeholder = "Search $long", kind = InputKind.Search)
            TextInput("ferry", {}, placeholder = "Search", kind = InputKind.Search)
            TextInput("secret", {}, label = "Code", kind = InputKind.Secret, error = long)
            TextInput("Find out why $long", {}, label = "Prompt", kind = InputKind.Lines())
            Meter("5 hours of $long", 0.89f, time = 0.75f)
            MessageBox("", {}, "A line for the stagehand", leading = { IconKey(AtlasIcon.Attach, {}, bare = true) }, trailing = { IconKey(AtlasIcon.ArrowUp, {}, lit = true) })
            Button("Send the whole debug log to the server you pick, with every line it holds", {}, kind = ButtonKind.Main, icon = AtlasIcon.Plus)
            androidx.compose.foundation.layout.Row(verticalAlignment = Alignment.CenterVertically) { Tag("beta", Atlas.colors.words, style = TagStyle.Outline) }
        }
    }

    @Test fun theCheckCatchesWhatItShould() {
        val e = runCatching {
            checkLayout(360, 1f, FontChoice.Jakarta) {
                androidx.compose.foundation.layout.Box(Modifier.size(30.dp).clickable { })
                Text("$long, and then all the harbours up to the north", maxLines = 1)
                androidx.compose.foundation.layout.Box {
                    Text("one on top")
                    Text("of another")
                }
            }
        }.exceptionOrNull()
        val msg = e?.message ?: ""
        assertTrue("target" in msg && "cut:" in msg && "words overlap" in msg, msg)
    }

    @Test fun width320() { for (s in listOf(1f, 0.85f, 2f)) for (f in FontChoice.entries) checkLayout(320, s, f) { Stress() } }
    @Test fun width360() { for (s in listOf(0.85f, 1f, 2f)) for (f in FontChoice.entries) checkLayout(360, s, f) { Stress() } }
    @Test fun width600() { for (s in listOf(0.85f, 1f, 2f)) for (f in FontChoice.entries) checkLayout(600, s, f) { Stress() } }
}
