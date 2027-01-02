package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.uitest.runComposeUiTest
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The largest type a phone's own settings give: 200 % since Android 14. */
internal const val LargestType = 2f

/**
 * Every part of the look by itself: drawn small and large, light and dark, with the largest type, with each font and from
 * right to left, nothing cut, nothing over another and nothing outside; and heard by its name.
 */
@OptIn(ExperimentalTestApi::class)
class PartsTest {
    /** One part: what is drawn, and what a screen reader must say for it ([heard], each somewhere in what it reads). */
    private class Part(val name: String, vararg val heard: String, val draw: @Composable () -> Unit)

    private val facts = listOf(FactPair("Acts", "asks first"), FactPair("Folder", "~/tideline/reports", code = true))
    private val parts = listOf(
        Part("AnswerRow", "Deny", "Approve") { AnswerRow(no = { Button("Deny", {}, kind = ButtonKind.Danger) }, yes = { Button("Approve", {}, kind = ButtonKind.Main) }) },
        Part("PageHead", "Usage", "Filter", "heron") {
            PageHead(keys = { HeadKey(AtlasIcon.Gauge, {}, "Usage"); HeadKey(AtlasIcon.Filter, {}, "Filter", changed = true, changedSays = "Filtered") }, end = { HeadWord("heron", Mark.Linked, {}, "Computer: heron") })
        },
        Part("HeadKey", "Sort") { HeadKey(AtlasIcon.Sort, {}, "Sort") },
        Part("HeadWord", "Computer: heron") { HeadWord("heron", Mark.Linked, {}, "Computer: heron") },
        Part("PageKeys", "Sessions", "History") { PageKeys(listOf("Sessions", "History"), 0, {}) },
        Part("SpiralMark", "Nebrio") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { SpiralMark(); Text("Nebrio") } },
        Part("StateSquare", "Count the boats") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { StateSquare(WorkState.Run); Text("Count the boats") } },
        Part("MeterBar", "42 %") { Column { Text("42 %"); MeterBar(0.42f, time = 0.3f) } },
        Part("TreeBox", "Count the boats") { TreeBox(listOf(false)) { Card(onClick = {}) { Text("Count the boats") } } },
        Part("BandDivider", "Small model") { StatusBand { BandFact(null, "Small model"); BandDivider(); BandFact("Acts", "asks first") } },
        Part("BandFact", "Context", "31 %") { StatusBand { BandFact("Context", "31 %") } },
        Part("BarChart", "Boats through the lock, hour by hour", "Boats through the lock") { BarChart("Boats through the lock", List(24) { Bar((it * 37 % 100) / 100f, "From $it to ${it + 1}") }, "Boats through the lock, hour by hour", "Next", "Previous", startLabel = "Midnight", endLabel = "11 at night") },
        Part("BarLine", "Ferries 17 %") { Column { Text("Ferries 17 %"); BarLine(0.17f) } },
        Part("BlockBox", "Wrote 14 pages") { BlockBox { Text("Wrote 14 pages") } },
        Part("Button", "Mend it") { Button("Mend it", {}, kind = ButtonKind.Main, icon = AtlasIcon.Check) },
        Part("Card", "Tide tables") { Card(onClick = {}, outline = Atlas.colors.yoursNow) { Text("Tide tables", style = Atlas.type.title) } },
        Part("CardFirstLine", "Tide tables", "heron", "Unread") { CardFirstLine("Tide tables", place = "heron", age = "3m", unread = true) },
        Part("Chips", "Working", "Needs input") { Chips(listOf("Working", "Needs input"), setOf(0), {}) },
        Part("ChoiceGroup", "Asks first") { ChoiceGroup { OneOfRow("Asks first", true, {}); OneOfRow("Never asks", false, {}) } },
        Part("OneOfRow", "Asks first", "Before it changes a file") { OneOfRow("Asks first", true, {}, subtitle = "Before it changes a file", icon = AtlasIcon.ModeHand) },
        Part("Code", "node --test harbour/") { Code("node --test harbour/", CodeKind.Command) },
        Part("CodeBlock", "const lines = 14") { CodeBlock("const lines = 14") },
        Part("Columns", "Two agents side by side") { Column { Text("Two agents side by side"); Columns(listOf(listOf(0.2f, 0.6f), listOf(0.5f, 0.3f)), height = 60.dp) } },
        Part("CommandBox", "node --test harbour/") { CommandBox("node --test harbour/") },
        Part("ContentRow", "Anything the caller likes") { ContentRow { Text("Anything the caller likes", Modifier.weight(1f)) } },
        Part("ChangedLine", "skip(sundays)") { ChangedLine(DiffEntry(DiffKind.Added, "skip(sundays)"), number = "14", digits = 3) },
        Part("ChangedLines", "skip(sundays)") { ChangedLines(listOf(DiffEntry(DiffKind.Header, "@@ -3,2 +3,2 @@"), DiffEntry(DiffKind.Removed, "keep(sundays)"), DiffEntry(DiffKind.Added, "skip(sundays)"))) },
        Part("Divider", "Above", "Below") { Column { Text("Above"); Divider(); Text("Below") } },
        Part("Dot", "Working") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Dot(Atlas.colors.go); Text("Working") } },
        Part("EmptyState", "Nothing ended yet", "New session") { EmptyState("Nothing ended yet", body = "What ends is listed here.", action = "New session", onAction = {}) },
        Part("Fact", "Address", "192.0.2.20") { Fact("Address", "192.0.2.20", code = true) },
        Part("FactList", "Acts", "asks first") { FactList(facts) },
        Part("FactRow", "Folder", "~/tideline/reports") { FactRow(facts) },
        Part("EqualGrid", "Agent: First agent", "Model: Large", "Account: Home") {
            EqualGrid { PickButton("First agent", {}, label = "Agent"); PickButton("Large", {}, label = "Model"); PickButton("Home", {}, Modifier.wholeRow(), label = "Account") }
        },
        Part("FillFlow", "Small", "Largest") { FillFlow { Button("Small", {}); Button("Largest", {}) } },
        Part("FloatLabel", "Tuesday, 14:02") { FloatLabel("Tuesday, 14:02") },
        Part("FootedColumn", "Describe the next tide", "Start") { FootedColumn(300.dp, body = { Text("Describe the next tide") }, foot = { Button("Start", {}, Modifier.fillMaxWidth(), kind = ButtonKind.Main) }) },
        Part("GroupHeading", "Needs input", "Folded") { GroupHeading("Needs input", true, {}, count = "2") },
        Part("Heading", "Ended", "4") { Heading("Ended", count = "4") },
        Part("Icon", "MCP servers") { Icon(AtlasIcon.Rack, label = "MCP servers") },
        Part("IconKey", "Search") { IconKey(AtlasIcon.Search, {}, lit = true, point = true) },
        Part("KeysAndMain", "Attach", "Start") { KeysAndMain(keys = { IconKey(AtlasIcon.Attach, {}, fills = true) }, main = { Button("Start", {}, kind = ButtonKind.Main) }) },
        Part("LinkRow", "Text size", "Small", "How the words look") { LinkRow("Text size", {}, value = "Small", subtitle = "How the words look") },
        Part("MarkRow", "Read three files") { MarkRow(Atlas.colors.go) { Text("Read three files") } },
        Part("MarkToCopy", "Words to copy") { MarkToCopy { Text("Words to copy") } },
        Part("MarkedText", "The harbour report") { MarkedText("The harbour report", listOf(4..10)) },
        Part("MessageBox", "A line for the stagehand") { MessageBox("", {}, "A line for the stagehand", leading = { IconKey(AtlasIcon.Attach, {}, bare = true) }) },
        Part("Meter", "5 hours: 58 percent used, 25 percent of the time gone") { Meter("5 hours", 0.58f, time = 0.25f) },
        Part("MovableRow", "Model", "Memory", "Move up", "Move down") {
            Column {
                MovableRow(true, true, {}) { Text("Model", Modifier.weight(1f)) }
                MovableRow(true, true, {}) { SwitchRow("Memory", true, {}, Modifier.weight(1f)) }
            }
        },
        Part("Nested", "Read last year's") { Nested(false) { Card(onClick = {}) { Text("Read last year's") } } },
        Part("Note", "Error", "Couldn't send the log", "Try again", "Close", "Only your organisation's rules hold.") {
            Column {
                Note(NoteKind.Error, "Couldn't send the log", body = "The server didn't answer.", action = "Try again", onAction = {}, onDismiss = {})
                // In a sheet beside others: the tag leaves the longest word too little of this width.
                Box(Modifier.width(270.dp)) { Note(NoteKind.Info, "Only your organisation's rules hold.") }
            }
        },
        Part("NoteBar", "Session renamed", "Undo") { NoteBar("Session renamed", "Undo", {}) },
        Part("NumberedLine", "skip(sundays)") { NumberedLine(12, 3, "skip(sundays)", Atlas.type.code, wrap = true) },
        Part("PaneDivider", "Width of the list") { Row(Modifier.height(80.dp)) { Box(Modifier.width(120.dp).fillMaxHeight()); PaneDivider({}, "Width of the list") } },
        Part("Panel", "Its address") { Panel { Text("Its address") } },
        Part("PickButton", "Model: Large") { PickButton("Large", {}, label = "Model") },
        Part("PickPairs", "Model: Large", "Computer: heron") { PickPairs { PickButton("Large", {}, label = "Model"); PickButton("heron", {}, label = "Computer") } },
        Part("OneOf", "Whatever it needs") { OneOf(true, {}) { Text("Whatever it needs", Modifier.weight(1f)) } },
        Part("HowFarLine", "Fetching, 40 percent") { HowFarLine(0.4, spoken = "Fetching, 40 percent") },
        Part("PromptRow", "Leave out the Sunday ferries") { PromptRow { Text("Leave out the Sunday ferries", Modifier.weight(1f)) } },
        Part("QuoteBar", "A line of the plan") { QuoteBar { Text("A line of the plan") } },
        Part("Section", "Display", "Open") { Section("Display", trailing = "2", folded = false, onFold = {}) { Text("Text size") } },
        Part("Segments", "Small", "Largest") { Segments(listOf("Small", "Medium", "Large", "Largest"), 0, {}) },
        Part("ShareLine", "First agent", "73 %") { ShareLine("First agent", "73 %", 0.73f) },
        Part("StateLine", "Needs input") { StateLine(WorkState.Ask, "Needs input", detail = "command") },
        Part("StateMark", "Working") { StateMark(Mark.Working) },
        Part("StateTag", "Error") { Row { StateTag(WorkState.Err) } },
        Part("StatusBand", "Completed") { StatusBand { StateTag(WorkState.Idle) } },
        Part("StopSlider", "How long", "an hour", "Kept for", "Never") {
            Column {
                StopSlider("How long", listOf("15 min", "1 h", "4 h"), 1, {}, spoken = { "an hour" })
                Box(Modifier.width(240.dp)) { StopSlider("Kept for", listOf("Never", "14 days", "30 days", "90 days"), 0, {}) }
            }
        },
        Part("Swatch", "First agent") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Swatch(SeriesLook.of(1)); Text("First agent") } },
        Part("SwitchFace", "On") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { SwitchFace(true); Text("On") } },
        Part("SwitchRow", "Ring at low water") { SwitchRow("Ring at low water", true, {}, subtitle = "Also while the phone is silent") },
        Part("Swipeable", "Tide tables") { Swipeable(true, {}, {}, leftLabel = "Mark read", rightLabel = "Dismiss") { Card(onClick = {}) { Text("Tide tables") } } },
        Part("TabStrip", "Chat") { TabStrip(listOf("Chat", "Files"), 0, {}, marked = { it == 1 }) },
        Part("Table", "Pier North, Boats 7", "Kept by Per") {
            Table(listOf(TableColumn("Pier"), TableColumn("Boats", numbers = true), TableColumn("Kept by")),
                listOf(listOf("North", "7", "Oda"), listOf("South, behind the sheds", "112", "Per")).map { r -> r.map { androidx.compose.ui.text.AnnotatedString(it) } })
        },
        Part("Tabs", "At a glance") { Tabs(listOf("At a glance", "Agents"), 0, {}) },
        Part("Tag", "beta") { Row { Tag("beta", Atlas.colors.words, style = TagStyle.Outline) } },
        Part("Text", "Low water at six", "A boat called ⟨U+202E⟩ in it") { Column { Text("Low water at six"); Text("A boat called ⟨U+202E⟩ in it") } },
        Part("TextInput", "Name", "No space in it") { TextInput("two herons", {}, label = "Name", error = "No space in it") },
        Part("TheirWords", "tides.example", "⟨U+202E⟩") { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { TheirWords("tides.example"); TheirWords("heron\u202Eelpmaxe.yes") } },
        Part("TickFace", "Ticked") { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { TickFace(true); Text("Ticked") } },
        Part("TickRow", "Answers") { TickRow("Answers", true, {}) },
        Part("TopBar", "Back", "Tide tables", "Search") { TopBar(title = "Tide tables", subtitle = "tideline on heron", onBack = {}, keys = { IconKey(AtlasIcon.Search, {}) }) },
        Part("TreeRow", "A sub-agent of a sub-agent") { TreeRow(listOf(true, false)) { Text("A sub-agent of a sub-agent", Modifier.padding(vertical = 8.dp)) } },
        Part("ZoomablePicture", "A tide table") { ZoomablePicture(tideTable, "A tide table", Zoom(), Modifier.height(80.dp)) },
    )

    /** Drawn over the page or behind it, so tried elsewhere by the test that is named; and what draws nothing itself. */
    private val elsewhere = mapOf(
        "Sheet" to SmallBoxTest::class, "Menu" to SmallBoxTest::class, "FullPane" to SmallBoxTest::class, "Dialog" to ConfirmTest::class, "Confirm" to ConfirmTest::class, "Toast" to BehaviourTest::class,
        "AtlasPlate" to ChartAndMotionTest::class, "AtlasTheme" to null, "AtlasRoot" to null, "AtlasChoices" to NestAndMoveTest::class,
    )

    private val tideTable by lazy {
        ImageBitmap(64, 40).also { Canvas(it).drawRect(0f, 0f, 64f, 40f, Paint().apply { color = Palette.Dark.go }) }
    }

    @Composable
    private fun All() = Column(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (p in parts) Box(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge)) { p.draw() }
    }

    @Test fun `no part of the look is left out here`() {
        val source = File("src/commonMain/kotlin/atlas").listFiles()!!.filter { it.extension == "kt" }.joinToString("\n") { it.readText() }
        val all = Regex("@Composable\n(?:@\\S+\n)*fun ([A-Z]\\w+)\\(").findAll(source).map { it.groupValues[1] }.toSet()
        assertTrue(all.size > 60, "$all")
        assertEquals(emptySet(), all - parts.map { it.name }.toSet() - elsewhere.keys, "parts without a place in this test")
        assertEquals(emptySet(), parts.map { it.name }.toSet() - all, "names that aren't parts any more")
    }

    @Test fun `nothing of a part is cut off, be it 320 or 1100 wide`() { for (w in listOf(320, 1100)) checkLayout(w, 1f, FontChoice.Jakarta) { All() } }
    @Test fun `each part is whole with the largest type, in each font`() { for (w in listOf(320, 600)) for (f in FontChoice.entries) checkLayout(w, LargestType, f) { All() } }
    @Test fun `each part is whole from right to left, also with the largest type`() { for (s in listOf(1f, LargestType)) checkLayout(360, s, FontChoice.Noto, rtl = true) { All() } }
    @Test fun `each part is whole on a light page`() = checkLayout(360, 1f, FontChoice.Atkinson, palette = Palette.Light) { All() }

    private fun SemanticsNode.said(): List<String> = listOfNotNull(
        config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(), config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text },
        config.getOrNull(SemanticsProperties.StateDescription), config.getOrNull(SemanticsProperties.Error),
        config.getOrNull(SemanticsProperties.EditableText)?.text,
    )
    private fun SemanticsNode.all(): List<SemanticsNode> = listOf(this) + children.flatMap { it.all() }

    @Test fun `each part is read out loud by its name, and nothing that can be pressed is without one`() = runComposeUiTest {
        setContent { Themed { Column(Modifier.width(360.dp).wrapContentHeight(unbounded = true)) { for (p in parts) Box(Modifier.testTag(p.name)) { p.draw() } } } }
        waitForIdle()
        val wrong = mutableListOf<String>()
        for (p in parts) {
            val nodes = onNodeWithTag(p.name).fetchSemanticsNode().all()
            val said = nodes.flatMap { it.said() }
            for (h in p.heard) if (said.none { h in it }) wrong += "${p.name}: \"$h\" isn't heard in $said"
            for (n in nodes) if ((n.config.getOrNull(SemanticsActions.OnClick) != null || n.config.getOrNull(SemanticsProperties.Role) != null) && n.said().none { it.isNotBlank() }) wrong += "${p.name}: something to press without a name"
        }
        assertTrue(wrong.isEmpty(), wrong.joinToString("\n"))
    }

    @Test fun gallery() {
        renderPng("parts_dark_320", widthDp = 320) { All() }
        renderPng("parts_dark_600", widthDp = 600) { All() }
        renderPng("parts_light", palette = Palette.Light) { All() }
        renderPng("parts_largest_type", fontScale = LargestType) { All() }
        renderPng("parts_atkinson", font = FontChoice.Atkinson) { All() }
        renderPng("parts_noto", font = FontChoice.Noto) { All() }
        renderPng("parts_right_to_left", rtl = true) { All() }
        renderPng("parts_pointer_light", widthDp = 600, pointing = Pointing.Pointer, palette = Palette.Light) { All() }
        // The page behind everything, in both looks.
        renderPng("home_light", heightDp = 1100, palette = Palette.Light) { ListOfSessions() }
        renderPng("question_light", heightDp = 700, palette = Palette.Light) { Confirm(true, "Take the old curtain down?", "Take it down", "Leave it up", {}, {}, body = "The new one already hangs behind it. The old one goes to the workshop and is cut up for costumes, so it won't hang again.") }
        renderPng("question_in_a_window", widthDp = 900, heightDp = 600, pointing = Pointing.Pointer) { Confirm(true, "Take the old curtain down?", "Take it down", "Leave it up", {}, {}, body = "The new one already hangs behind it. The old one goes to the workshop and is cut up for costumes, so it won't hang again.") }
    }
}
