package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertTrue

/** The gallery: every piece in every state, at 360dp, drawn to PNG files in look/gallery/. */
class GalleryTest {

    @Composable
    private fun Page(title: String, count: String? = null, content: @Composable ColumnScope.() -> Unit) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Metrics.rowGap),
        ) {
            Heading(title, count = count, modifier = Modifier.padding(bottom = 16.dp))
            content()
        }
    }

    @Composable
    private fun Caption(text: String) {
        Text(text, Modifier.padding(top = 8.dp), style = Atlas.type.body, color = Atlas.colors.second)
    }

    @Composable
    private fun ButtonsPage() = Page("Buttons") {
        Caption("Main: default, pressed, disabled")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button("Main", {}, kind = ButtonKind.Main)
            Held { Button("Main", {}, kind = ButtonKind.Main) }
            Button("Main", {}, kind = ButtonKind.Main, enabled = false)
        }
        Caption("Outline: default, pressed, disabled")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button("Outline", {}); Held { Button("Outline", {}) }; Button("Outline", {}, enabled = false)
        }
        Caption("Danger: default, pressed, disabled")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button("Danger", {}, kind = ButtonKind.Danger); Held { Button("Danger", {}, kind = ButtonKind.Danger) }; Button("Danger", {}, kind = ButtonKind.Danger, enabled = false)
        }
        Caption("Quiet: default, pressed, disabled")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button("Quiet", {}, kind = ButtonKind.Quiet); Held { Button("Quiet", {}, kind = ButtonKind.Quiet) }; Button("Quiet", {}, kind = ButtonKind.Quiet, enabled = false)
        }
        Caption("with a glyph, at work, and more words than a line holds")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button("Add a puppet", {}, kind = ButtonKind.Main, icon = AtlasIcon.Plus)
            Button("Restringing", {}, kind = ButtonKind.Outline, busy = true)
        }
        Button("Print the running order for the lighting desk, with every cue of all three acts", {}, Modifier.fillMaxWidth())
        Caption("icon keys: default, pressed, lit, a point, disabled, small")
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconKey(AtlasIcon.Search, {})
            Held { IconKey(AtlasIcon.Search, {}) }
            IconKey(AtlasIcon.Sort, {}, lit = true, point = true)
            IconKey(AtlasIcon.Plus, {}, tint = Atlas.colors.go)
            IconKey(AtlasIcon.Gauge, {}, enabled = false)
            IconKey(AtlasIcon.ArrowUp, {}, onLongClick = {}, toHold = true)
            Held { IconKey(AtlasIcon.ArrowUp, {}, onLongClick = {}, toHold = true) }
            IconKey(AtlasIcon.Gauge, {}, small = true)
        }
        Caption("a no and a yes, side by side")
        NoAndYes("Approve", "Deny")
    }

    @Test fun buttons() {
        renderPng("buttons") { ButtonsPage() }
        renderPng("buttons_noto", font = FontChoice.Noto) { ButtonsPage() }
        renderPng("buttons_atkinson", font = FontChoice.Atkinson) { ButtonsPage() }
    }

    @Test fun containers() { renderPng("boxes") {
        Page("Containers", count = "3") {
            Caption("card: as it is, held down, one that waits for the person")
            Card(onClick = {}) { Text("One puppet, one card", style = Atlas.type.input) }
            Held { Card(onClick = {}) { Text("The same with a finger on it", style = Atlas.type.input) } }
            Card(onClick = {}, outline = Atlas.colors.yoursNow) { Text("The dragon's left wing is off its wire", style = Atlas.type.input) }
            Caption("a session card: first line, state, facts")
            Card(onClick = {}, onLongClick = {}, outline = Atlas.colors.yoursNow) {
                CardFirstLine("Time the thunder", place = "trapdoor", age = "6m")
                CommandBox("python3 cues.py --act 2 --only storm")
                NoAndYes("Approve", "Deny")
                FactRow(listOf(FactPair("Works with", "opus"), FactPair("effort", "high")))
            }
            Card(onClick = {}) {
                CardFirstLine("Keep the moon from rising twice when the second act is played after an interval", place = "trapdoor", unread = true, cutTitle = true)
                StateLine(WorkState.Run, "Working", detail = "2 sub-agents")
            }
            Caption("panel, with facts and a button")
            Panel {
                Fact("Reached at", "https://198.51.100.61:6327", code = true)
                Fact("Runs", "1.0.4", code = true)
                Button("Retire this puppet", {}, kind = ButtonKind.Danger)
            }
            Caption("section, with a word below its heading and one at its end")
            Section("Prompter", trailing = "2 of 5 changed", subtitle = "What whoever holds the strings reads from.") {
                LinkRow("Lines ahead", {}, value = "Three")
                LinkRow("Whose lines", {}, value = "Everybody's")
            }
            Caption("group headings: open and folded")
            GroupHeading("Needs input", false, {}, count = "3", color = Atlas.colors.yoursNow)
            GroupHeading("Working", true, {}, count = "5")
            Caption("notes: info, warning, error")
            Note(NoteKind.Info, "The posters are printed", body = "Forty of them lie at the box office.", action = "Fetch them", onAction = {}, onDismiss = {})
            Note(NoteKind.Warning, "The fog machine is nearly dry", body = "It lasts for one more storm. Fill it before Saturday, or the ghost walks on in plain view.")
            Note(NoteKind.Error, "The curtain is stuck", body = "Halfway up, on the left.", action = "Pull again", onAction = {})
            Caption("an empty list")
            EmptyState("Nobody in the wings", body = "Whoever has no part in tonight's play hangs here by their strings.", action = "Bring one down", onAction = {})
            Caption("pick rows with content of their own: chosen, not, not to be had, long words")
            ChoiceGroup {
                OneOf(true, {}) {
                    Text("Marionettes", Modifier.weight(1f), style = Atlas.type.input)
                    Tag("TONIGHT", Atlas.colors.words, style = TagStyle.Outline)
                }
                OneOf(false, {}) { Text("Shadow figures", style = Atlas.type.input) }
                OneOf(false, {}, enabled = false) { Text("Hand puppets, at the cleaner's", style = Atlas.type.input) }
                OneOf(false, {}) { Text("everything-that-was-ever-carved-for-the-play-about-the-lighthouse-keeper", style = Atlas.type.input) }
            }
            Caption("a command, and code")
            CommandBox("python3 -m unittest strings")
            CodeBlock("cues = [c for c in act if c.at < curtain]")
        }
    } }

    @Test fun rows() { renderPng("rows") {
        Page("Rows and choices") {
            Caption("list rows: default, pressed, a glyph and a value, disabled, long words")
            LinkRow("Seats", {}, subtitle = "Who sits where")
            Held { LinkRow("Seats", {}, subtitle = "Who sits where") }
            LinkRow("Lighting desk", {}, icon = AtlasIcon.Computer, value = "trapdoor")
            LinkRow("Second balcony", {}, subtitle = "Shut until the railing is mended", enabled = false)
            LinkRow("Let latecomers in between two scenes, by the side door and without a lamp", {}, subtitle = "From the next evening on. Tonight's doors stay as they were announced.", value = "Never")
            Caption("switches: on, off, held down, not to be moved")
            SwitchRow("Bell before each act", true, {}, subtitle = "Three times, a minute apart")
            SwitchRow("Bell before each act", false, {})
            Held { SwitchRow("Bell before each act", true, {}) }
            SwitchRow("Bell before each act", true, {}, enabled = false)
            Caption("ticks and choices")
            TickRow("Strings waxed", true, {})
            TickRow("Joints oiled", false, {})
            ChoiceGroup {
                OneOfRow("Dusk", true, {}, subtitle = "Blue from the left, and the lamp in the window")
                OneOfRow("Dark", false, {})
                OneOfRow("Waits for a nod", false, {}, subtitle = "Before every change of light.", icon = AtlasIcon.ModeHand)
                OneOfRow("Waits for nobody", false, {}, subtitle = "The storm comes when it comes.", icon = AtlasIcon.ModeShieldOff, iconTint = Atlas.colors.stop, titleColor = Atlas.colors.stop)
            }
            Caption("segments, the last not to be had, then tabs, then none chosen")
            Segments(listOf("Act 1", "Act 2", "Act 3", "Encore"), 0, {}, enabled = { it != 3 })
            Tabs(listOf("Tonight", "Cast", "Lights and fog", "Who has the keys", "Bills"), 0, {})
            Segments(listOf("moonrise", "curtain-call"), null, {})
            Caption("chips that filter")
            Chips(listOf("Has lines", "Flies", "Is a ghost", "Carved this year"), setOf(0, 2), {})
            Caption("tags")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StateTag(WorkState.Run); StateTag(WorkState.Ask); StateTag(WorkState.End)
                Tag("matinee", Atlas.colors.words, style = TagStyle.Outline, textStyle = Atlas.type.tag)
            }
            Caption("facts: short, longer than its line, code, then a row that wraps and the same held to one line")
            Fact("Runs for", "95 min")
            Fact("Reached at", "https://the-computer-under-the-stage.example.internal:6327/join", code = true)
            Fact("Lies in", "~/moonrise/cues/act-two/storm", code = true)
            FactRow(listOf(FactPair("Context", "38%"), FactPair("May", "read only"), FactPair("5 hours", "22%"), FactPair("7 days", "61%"), FactPair("Branch", "rehearsal/ghosts-on-wires-and-other-late-entrances")))
            FactRow(listOf(FactPair("Context", "38%"), FactPair("May", "read only"), FactPair("5 hours", "22%"), FactPair("7 days", "61%"), FactPair("Branch", "rehearsal/ghosts-on-wires-and-other-late-entrances")), oneLine = true)
        }
    } }

    @Composable
    private fun InputsPage() = Page("Text boxes") {
        Caption("empty, with its label and a line of help")
        TextInput("", {}, label = "Stage name", placeholder = "What the bill calls it", help = "The carver's name for it stays on its back.")
        Caption("filled")
        TextInput("Old Barnaby", {}, label = "Stage name")
        Caption("an error")
        TextInput("Barnaby", {}, label = "Stage name", error = "Another puppet has that name.")
        Caption("disabled")
        TextInput("Old Barnaby", {}, label = "Stage name", enabled = false)
        Caption("several lines, long words wrapping")
        TextInput("Work out why the ghost comes on before the clock has finished striking whenever the second act begins late", {}, label = "Task", help = "Nothing is added to it.", kind = InputKind.Lines())
        TextInput("", {}, label = "Temper", placeholder = "How it moves when it's cross", error = "The others need to know.", kind = InputKind.Lines())
        Caption("search: empty, and with words")
        TextInput("", {}, placeholder = "Search the prop room", kind = InputKind.Search)
        TextInput("lantern", {}, placeholder = "Search the prop room", kind = InputKind.Search)
        Caption("a number, and an error")
        TextInput("7714", {}, label = "Port", kind = InputKind.Digits)
        TextInput("70002", {}, label = "Port", kind = InputKind.Digits, error = "The highest there is, is 65535.")
        Caption("a secret, hidden")
        TextInput("seven-velvet-owls", {}, label = "Key to the prop room", kind = InputKind.Secret, help = "The caretaker has it.")
        Caption("the chat's message box")
        MessageBox("", {}, "A line for the stagehand",
            leading = { IconKey(AtlasIcon.Attach, {}, bare = true, iconSize = 20.dp, tint = Atlas.colors.second) },
            trailing = { IconKey(AtlasIcon.ArrowUp, {}, lit = true, face = 44.dp) })
    }

    @Test fun inputs() { renderPng("inputs") { InputsPage() } }

    @Test fun dialog() { renderPng("question", heightDp = 1500) {
        Confirm(
            true, "Leave the trapdoor open?", "Leave it open", "Shut it", {}, {},
            body = "Whoever comes on from the left then has to know where it is. It shuts by itself when the curtain falls, and the stagehand hears a click.",
        )
    } }

    @Test fun sheet() { renderPng("sheet", heightDp = 1500) {
        Sheet(true, {}, title = "The last scene") {
            Text("The last scene", style = Atlas.type.title, heading = true)
            Text("What is seen while the audience goes.", style = Atlas.type.body, color = Atlas.colors.second)
            ChoiceGroup {
                OneOfRow("The empty stage", true, {}, subtitle = "One lamp, and the strings let down where everybody can see them")
                OneOfRow("The curtain", false, {}, subtitle = "Down before the applause is over")
            }
            SwitchRow("Music on the way out", true, {})
        }
    } }

    @Test fun toast() { renderPng("passing_note", heightDp = 400) {
        Toast("Barnaby went back to the wings.", true, {}, action = "Restore", onAction = {}, durationMs = 45_000, bottomOffset = 12.dp)
    } }

    @Test fun states() { renderPng("marks") {
        Page("Marks and states") {
            Caption("marks at 10, 16 and 20dp: working, needs input, resting, refused, linked, looking, off, not paired")
            for (s in listOf(10, 16, 20)) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (m in Mark.entries) StateMark(m, size = s.dp)
                }
            }
            Caption("tags, filled and in outline, each the other way about below")
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (s in WorkState.entries) StateTag(s) }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (s in WorkState.entries) StateTag(s, short = true) }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (s in WorkState.entries) StateTag(s, style = if (stateTagStyle(s) == TagStyle.Filled) TagStyle.Outline else TagStyle.Filled) }
            Caption("lines of state in words")
            StateLine(WorkState.Ask, "Needs input", detail = "a question")
            StateLine(WorkState.Run, "Working")
            StateLine(WorkState.Err, "Failed", detail = "exit code 70")
            StateLine(WorkState.Idle, "Completed")
            Caption("first lines of cards")
            CardFirstLine("Count the strings before each show", age = "2m")
            CardFirstLine("Rain for act three", place = "trapdoor", unread = true)
            CardFirstLine("Find out who left the owl in the spotlight after the matinee last Sunday", age = "51m", cutTitle = true)
            Caption("meters: room enough, from 75 %, from 90 %, used up")
            Meter("5 hours", 0.18f, time = 0.43f)
            Meter("7 days", 0.82f, time = 0.57f)
            Meter("Memory", 0.93f)
            Meter("One model's week", 1f, time = 0.79f)
        }
    } }

    @Test fun icons() { renderPng("icons") {
        Page("Icons") {
            Caption("1.5dp line on a 24dp grid, with what a screen reader says")
            for (row in AtlasIcon.entries.chunked(2)) {
                Row(Modifier.fillMaxWidth()) {
                    for (i in row) {
                        Row(Modifier.weight(1f).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(i, label = EnglishStrings.icon(i))
                            Text(EnglishStrings.icon(i), style = Atlas.type.body, color = Atlas.colors.second)
                        }
                    }
                    repeat(2 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    } }

    /** The eight permission modes, large and small, on both grounds: each has to be told from the others at a glance. */
    @Test fun modes() {
        val modes = listOf(AtlasIcon.ModeHand, AtlasIcon.ModePencil, AtlasIcon.ModePlan, AtlasIcon.ModeBolt, AtlasIcon.ModePadlock, AtlasIcon.ModeEye, AtlasIcon.ModeShieldOff, AtlasIcon.ModeUnknown)
        fun page(name: String, palette: Palette) = renderPng(name, palette = palette) {
            Page("Permission modes") {
                for (i in modes) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (s in listOf(48, 20, 18)) Icon(i, size = s.dp, tint = when (i) { AtlasIcon.ModeBolt -> Atlas.colors.yoursNow; AtlasIcon.ModeShieldOff -> Atlas.colors.stop; else -> Atlas.colors.second }, label = if (s == 48) EnglishStrings.icon(i) else null)
                    Text(EnglishStrings.icon(i), Modifier.weight(1f), style = Atlas.type.input)
                }
                Caption("an isolated session's own mark, beside the mode's")
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Icon(AtlasIcon.Isolated, size = 18.dp, label = "Isolated session"); Icon(AtlasIcon.ModeBolt, size = 18.dp, tint = Atlas.colors.yoursNow, label = "Auto") }
            }
        }
        page("modes", Palette.Dark); page("modes_light", Palette.Light)
    }

    @Test fun bars() { renderPng("bars") {
        TopBar(title = "Light the back of the moon", subtitle = "moonrise on trapdoor", onBack = {})
        StatusBand {
            StateTag(WorkState.Idle); BandDivider(); BandFact("Context", "38%"); BandDivider(); BandFact("May", "read only"); BandDivider()
            BandFact("5 hours", "22%"); BandFact("resets", "in 3 h 50 min"); BandDivider(); BandFact("Branch", "rehearsal/ghosts-on-wires-and-other-late-entrances")
        }
        Spacer(Modifier.height(16.dp))
        TopBar(leading = { Box(Modifier.size(Metrics.target), contentAlignment = Alignment.Center) { StateMark(Mark.Working, size = 20.dp) } }, keys = {
            IconKey(AtlasIcon.Gauge, {}); IconKey(AtlasIcon.Sort, {}); IconKey(AtlasIcon.Search, {})
            IconKey(AtlasIcon.Plus, {}, tint = Atlas.colors.go)
        })
        Spacer(Modifier.height(16.dp))
        TopBar(title = "Everybody's entrances, and the doors they come in by", onBack = {}, keys = {
            IconKey(AtlasIcon.Search, {}); IconKey(AtlasIcon.More, {})
        })
        Spacer(Modifier.height(16.dp))
        Box(Modifier.padding(horizontal = 12.dp)) {
            MessageBox("", {}, "A line for the stagehand",
                leading = { IconKey(AtlasIcon.Attach, {}, bare = true, iconSize = 20.dp, tint = Atlas.colors.second) },
                trailing = { IconKey(AtlasIcon.ArrowUp, {}, lit = true, face = 44.dp) })
        }
    } }

    @Test fun barsAtTheLargestType() { renderPng("bars_largest_320", widthDp = 320, fontScale = LargestType) {
        TopBar(title = "Light the back of the moon", subtitle = "moonrise on trapdoor", onBack = {}, keys = { IconKey(AtlasIcon.Search, {}); IconKey(AtlasIcon.More, {}) })
        Divider()
        TopBar(title = "Prompter", onBack = {})
        Divider()
        TopBar(title = "Who was late", onBack = {}, endsInKey = false, keys = { Button("Read them out", {}); Button("Forgive", {}) })
    } }

    @Test fun tables() {
        val columns = listOf(TableColumn("Puppet"), TableColumn("Strings", numbers = true), TableColumn("Held by", CellSide.End))
        val rows = listOf(listOf("Owl", "9", "Ilse"), listOf("Dragon, with both wings and the tail that has to be carried by a second person", "146", "Tomás"), listOf("moth ⟨U+202E⟩", "1,038", "Марионетка")).map { r -> r.map { androidx.compose.ui.text.AnnotatedString(it) } }
        val page: @Composable () -> Unit = {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Table(columns, rows, big = true)
                Table(columns.map { it.copy(heading = androidx.compose.ui.text.AnnotatedString("")) }.take(2), rows.map { it.take(2) }, wide = true)
                Box(Modifier.width(130.dp)) { Table(columns, rows) }
            }
        }
        renderPng("tables") { page() }
        renderPng("tables_largest_320", widthDp = 320, fontScale = LargestType) { page() }
    }

    @Test fun yoursNowBanner() { renderPng("yours_now", heightDp = 480) {
        Box(Modifier.padding(12.dp)) {
            Panel(outline = Atlas.colors.yoursNow) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Tag("Needs input", Atlas.colors.yoursNow, textStyle = Atlas.type.tag)
                    Text("Time the thunder · command", Modifier.weight(1f), color = Atlas.colors.quiet)
                    IconKey(AtlasIcon.Close, {}, small = true, face = 24.dp, tint = Atlas.colors.second)
                }
                Text("python3 -m unittest strings", style = Atlas.type.code)
                NoAndYes("Approve", "Deny")
            }
        }
    } }

    @Test fun plate() {
        renderPng("chart", widthDp = 360, heightDp = 800, density = 2f) { AtlasPlate() }
    }

    @Test fun historyOverChart() { renderPng("list_over_chart", heightDp = 1100) {
        Box(Modifier.fillMaxSize()) {
            AtlasPlate()
            Column(Modifier.padding(horizontal = 12.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                Heading("Over", count = "7")
                TextInput("", {}, placeholder = "A name from the playbill", kind = InputKind.Search)
                Segments(listOf("moonrise", "curtain-call"), null, {})
                Spacer(Modifier.height(8.dp))
                Heading("Today")
                for ((title, age) in listOf("Count the strings before each show" to "2m", "Find out who left the owl in the spotlight after the matinee last Sunday" to "51m", "Quieter wheels for the dragon" to "4h")) {
                    Card(onClick = {}) {
                        CardFirstLine(title, cutTitle = true)
                        Text("Completed", color = Atlas.colors.second)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("opus / high", Modifier.weight(1f), style = Atlas.type.code)
                            Text(age, style = Atlas.type.code, color = Atlas.colors.quiet)
                            Icon(AtlasIcon.ModeHand, Modifier.padding(start = 6.dp), tint = Atlas.colors.second, size = 16.dp)
                        }
                    }
                }
            }
        }
    } }

    @Test fun settingsOverChart() { renderPng("settings_over_chart", heightDp = 1500) {
        Box(Modifier.fillMaxSize()) {
            AtlasPlate(recede = true)
            Column(Modifier.padding(horizontal = 12.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                Heading("Houses")
                LinkRow("trapdoor", {}, subtitle = "Under the stage, beside the boiler", trailing = {
                    StateMark(Mark.Linked, size = 12.dp, label = "")
                    Text("Lit", style = Atlas.type.code, color = Atlas.colors.go)
                })
                LinkRow("Evenings played", {}, subtitle = "By play, and how many came")
                LinkRow("On the bill", {}, subtitle = "What is played until the summer")
                Heading("This house", Modifier.padding(top = 12.dp))
                LinkRow("Seats", {}, subtitle = "Who sits where, and who never pays")
                LinkRow("Doors", {}, subtitle = "When they open, and which one creaks")
                Section("Prompter") {
                    Panel {
                        Text("Lines ahead", style = Atlas.type.strong)
                        Text("More of them, and whoever speaks can breathe where they like.", color = Atlas.colors.second)
                        Segments(listOf("One", "Three", "Eight"), 1, {})
                    }
                    Panel {
                        Text("Whose lines", style = Atlas.type.strong)
                        Text("The narrator's stand in between either way.", color = Atlas.colors.second)
                        Segments(listOf("Everybody's", "The ghost's", "Only one's own"), 0, {})
                    }
                }
                Section("Fog") {
                    SwitchRow("Under the seats too", false, {}, subtitle = "Children like it. The first row may ask for blankets.")
                }
                Section("The house") {
                    Panel { Fact("Seats", "84") }
                    LinkRow("Who built it", {}, subtitle = "And what the three beams are called")
                }
                Section("Used up") {
                    Panel {
                        Meter("Fog", 0.22f, time = 0.23f)
                        Meter("Candles", 0.61f, time = 0.4f)
                    }
                }
            }
        }
    } }

    @Test fun failedNote() { renderPng("note_failed", heightDp = 300, font = FontChoice.Jakarta) {
        Box(Modifier.padding(12.dp)) {
            Note(NoteKind.Warning, "The thunder came late", body = "The sheet hung from one hook. Hang it from both, then shake it once to hear.", action = "Shake it", onAction = {})
        }
    } }

    @Test fun rightToLeftAndScale() {
        renderPng("rows_rtl", rtl = true) {
            Page("Rows and choices") {
                TopBar(title = "Light the back of the moon", subtitle = "moonrise on trapdoor", onBack = {})
                LinkRow("Seats", {}, subtitle = "Who sits where", value = "84")
                SwitchRow("Bell before each act", true, {})
                Note(NoteKind.Error, "The curtain is stuck", body = "Halfway up, on the left.", action = "Pull again", onAction = {}, onDismiss = {})
                NoAndYes("Approve", "Deny")
                Meter("5 hours", 0.18f, time = 0.43f)
            }
        }
        renderPng("buttons_largest", fontScale = 2f) { ButtonsPage() }
        renderPng("buttons_small_type_320", widthDp = 320, fontScale = 0.85f) { ButtonsPage() }
        renderPng("inputs_largest_320", widthDp = 320, fontScale = 2f) { InputsPage() }
    }

    @Test fun galleryFilesExist() {
        assertTrue(galleryDir.isDirectory)
    }
}

/** Draws [content] as it looks while held down (the real held look, forced on). */
@Composable
internal fun Held(content: @Composable () -> Unit) =
    androidx.compose.runtime.CompositionLocalProvider(LocalForcePressed provides true, content = content)
