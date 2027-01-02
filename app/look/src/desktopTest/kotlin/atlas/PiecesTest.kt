package atlas

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.ScrollWheel
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.click
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import atlas.uitest.runComposeUiTest
import atlas.uitest.runSkikoComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The pieces in their states: answers that stack at large text, tabs that wrap, small marks, the note bar, picking buttons, the
 * lines of a record, a file's differences, charts, progress, the picture that zooms, swiping; and what a pointer brings (the
 * menu where it pressed, hover, tips, scrollbars, the line between panes). Drawn into look/gallery/.
 */
@OptIn(ExperimentalTestApi::class)
class PiecesTest {

    @Composable
    private fun Page(title: String, content: @Composable ColumnScope.() -> Unit) =
        Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 24.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            Heading(title, modifier = Modifier.padding(bottom = 12.dp))
            content()
        }

    @Composable
    private fun Caption(text: String) = Text(text, Modifier.padding(top = 8.dp), color = Atlas.colors.second)

    @Composable
    private fun AnswersPage() = Page("Answers") {
        Caption("The no at the left, the yes beside it, of one size")
        NoAndYes("Approve", "Deny")
        Caption("Busy")
        Button("Approve", {}, Modifier.fillMaxWidth(), kind = ButtonKind.Main, busy = true)
        Caption("Long words wrap")
        NoAndYes("Allow reading in this folder for this session", "Deny and say why")
    }

    @Composable
    private fun MarksPage() = Page("Tabs, marks and the note bar") {
        Caption("Tabs that wrap")
        Tabs(listOf("At a glance", "By the way", "Agents", "Denied", "Background", "MCP servers", "Permissions", "Session"), 2, {})
        Caption("Small marks: one line, and wrapping")
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Tag("large", Atlas.colors.second, style = TagStyle.Outline)
            Tag("3 denied", Atlas.colors.yoursNow, style = TagStyle.Outline)
        }
        Tag("a mark long enough that it has to go on to a second line", Atlas.colors.second, style = TagStyle.Outline, wrap = true)
        Caption("The note bar, with and without its action")
        NoteBar("Session renamed.", null, {})
        NoteBar("Press Back again to leave.", "Stay", {})
        Caption("Words with a search's match marked")
        MarkedText("The harbour report reads the CSV files", listOf(4..10, 33..36))
    }

    @Composable
    private fun PicksPage() = Page("Picking (the new session's sheet)") {
        PickPairs {
            PickButton("workshop", {}, label = "Computer", icon = AtlasIcon.Rack)
            PickButton("~/tideline", {}, label = "Folder", icon = AtlasIcon.Folder)
            PickButton("First agent", {}, label = "Agent", icon = AtlasIcon.Sizes)
            PickButton("Default", {}, label = "Model", enabled = false)
        }
        Caption("Keys and the main press")
        KeysAndMain(Modifier.fillMaxWidth(), keys = { IconKey(AtlasIcon.Attach, {}, label = "Attach", fills = true) }, main = { Button("Start", {}, kind = ButtonKind.Main) })
    }

    @Composable
    private fun ChatPage() = Page("A chat's rows and a file's differences") {
        PromptRow { Text("Leave out the ferries that don't sail today", Modifier.weight(1f)) }
        MarkRow(Atlas.colors.go) { Text("Read 3 files · 2.1 s", color = Atlas.colors.second) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Dot(Atlas.colors.go); Dot(Atlas.colors.yoursNow); Dot(Atlas.colors.stop) }
        BlockBox { Text("node --test", style = Atlas.type.code) }
        BlockBox(outline = Atlas.colors.yoursNow) { Text("Asked: run the migration?", style = Atlas.type.code) }
        FloatLabel("Tuesday 14:02")
        QuoteBar { Text("A quoted line from the plan.") }
        ChangedLines(listOf(
            DiffEntry(DiffKind.Header, "From line 12, in readTimetable"),
            DiffEntry(DiffKind.Context, "for (line in lines) {"),
            DiffEntry(DiffKind.Removed, "    rows += parse(line)"),
            DiffEntry(DiffKind.Removed, "    // a row of the winter timetable, which the harbour office sends in November"),
            DiffEntry(DiffKind.Added, "    if (line.isBlank()) continue"),
            DiffEntry(DiffKind.Added, "    rows += parse(line.trim())"),
            DiffEntry(DiffKind.Added, "    // a row of the summer timetable, which the harbour office sends in November"),
            DiffEntry(DiffKind.Context, "}"),
        ))
        Caption("Numbered lines of a file")
        NumberedLine(9, 2, "val rows = mutableListOf<Row>()", Atlas.type.code, wrap = false)
        NumberedLine(10, 2, "for (line in lines) {", Atlas.type.code, wrap = false)
    }

    @Composable
    private fun ChartsPage() = Page("Charts and progress") {
        BarChart("Seats taken, sixteen evenings", List(16) { Bar(((it * 37) % 100) / 100f, "Evening ${it + 1}") }, "Seats taken on each of sixteen evenings", "Next", "Previous", startLabel = "First night", endLabel = "Last night")
        Caption("Columns, one series and stacked")
        Columns(listOf(listOf(0.2f, 0.5f, 0.9f, 0.4f, 0.7f)), height = 80.dp)
        Columns(listOf(listOf(0.2f, 0.3f, 0.4f, 0.1f), listOf(0.3f, 0.2f, 0.4f, 0.5f)), stacked = true, chosen = 2, height = 80.dp)
        Caption("Series looks, told apart without colour")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for (i in 0 until 6) Swatch(SeriesLook.of(i)) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for (i in 0 until 6) Swatch(SeriesLook.of(i), line = true) }
        Caption("A bar, a share, progress known and not")
        BarLine(0.38f)
        ShareLine("First agent", "73%", 0.73f)
        HowFarLine(0.55, spoken = "55 percent")
        HowFarLine(null, spoken = "Downloading")
    }

    @Composable
    private fun GesturesPage(picture: ImageBitmap) = Page("Swiping and zooming") {
        Swipeable(true, {}, {}, leftLabel = "Mark read", rightLabel = "Dismiss") {
            Card(onClick = {}) { Text("A card that can be swiped either way") }
        }
        val zoom = Zoom().also { it.scale = 2f }
        ZoomablePicture(picture, "A picture, zoomed twice", zoom, Modifier.height(160.dp))
    }

    @Composable
    private fun PointerPage() = Page("Under a pointer") {
        Caption("Keys are 32dp; the one under the pointer lights")
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            IconKey(AtlasIcon.Search, {}, label = "Search", shortcut = "Ctrl+F")
            IconKey(AtlasIcon.Plus, {}, label = "New session", shortcut = "Ctrl+N")
            IconKey(AtlasIcon.Sliders, {}, label = "Settings", shortcut = "Ctrl+,")
        }
        Caption("A list with its scrollbar, and the line between two panes")
        Row(Modifier.height(140.dp)) {
            val s = rememberScrollState(60)
            Column(Modifier.width(160.dp).scrollbar(s).verticalScroll(s)) { for (i in 1..20) Text("Row $i") }
            PaneDivider({}, "Width of the list")
            Box(Modifier.weight(1f)) { Text("The chosen session", Modifier.padding(8.dp)) }
        }
        Caption("The menu, opened where the pointer pressed")
        val m = rememberMenu()
        Box(Modifier.fillMaxWidth().height(220.dp)) {
            Text("A card, pressed with the other button", Modifier.padding(8.dp))
        }
        LaunchedEffect(Unit) { m.openAtPoint(Offset(120f, 760f)) }
        Menu(m, menuLines(), title = "Mend the report")
    }

    private fun menuLines() = listOf(
        MenuItem("Rename", {}, AtlasIcon.Edit),
        MenuItem("Model", {}, AtlasIcon.Sizes, detail = "large"),
        MenuItem("Permission rules", {}, AtlasIcon.ModeHand, shortcut = "Ctrl+R"),
        MenuItem("End the job", {}, AtlasIcon.Stop, enabled = false, detail = "Not running"),
        MenuItem("Take off this phone", {}, AtlasIcon.Trash, danger = true, apart = true),
    )

    private fun swatchPicture(): ImageBitmap {
        val bmp = org.jetbrains.skia.Bitmap(); bmp.allocN32Pixels(64, 40)
        bmp.erase(0xFF6FE0C2.toInt())
        return org.jetbrains.skia.Image.makeFromBitmap(bmp).toComposeImageBitmap()
    }

    @Test fun gallery() {
        renderPng("answers") { AnswersPage() }
        renderPng("answers_200pct", widthDp = 320, fontScale = 2f) { AnswersPage() }
        renderPng("tabs_and_notes") { MarksPage() }
        renderPng("tabs_and_notes_200pct", widthDp = 320, fontScale = 2f) { MarksPage() }
        renderPng("picks") { PicksPage() }
        renderPng("lines") { ChatPage() }
        renderPng("charts") { ChartsPage() }
        renderPng("gestures") { GesturesPage(swatchPicture()) }
        renderPng("pointer", heightDp = 900, pointing = Pointing.Pointer) { PointerPage() }
        renderPng("touch_menu", heightDp = 900, pointing = Pointing.Touch) { PointerPage() }
        for (n in listOf("answers", "tabs_and_notes", "picks", "lines", "charts", "gestures", "pointer", "touch_menu")) assertTrue(java.io.File(galleryDir, "$n.png").length() > 1000)
    }

    @Test fun `the dot of a line stands level with its first line of text, at any size of text`() {
        for (scale in listOf(1f, 2f)) runSkikoComposeUiTest(Size(300f, 120f), Density(1f, scale)) {
            setContent { Themed(fontScale = scale) { MarkRow(androidx.compose.ui.graphics.Color.Red) { Text("One", style = Atlas.type.input) } } }
            val seen = onRoot().captureToImage().toPixelMap()
            val rows = (0 until seen.height).filter { y -> (0 until 40).any { x -> seen[x, y].let { it.red > 0.8f && it.green < 0.2f } } }
            val middle = 3f + 19f * scale / 2
            assertTrue(rows.isNotEmpty() && kotlin.math.abs((rows.first() + rows.last() + 1) / 2f - middle) <= 1f, "at $scale: $rows, not about $middle")
        }
    }

    @Test fun `under a pointer nothing is swiped, by whatever hand, and a drag is no press`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(600f, 400f), Density(1f)) {
            val did = mutableListOf<String>()
            val list = androidx.compose.foundation.ScrollState(0)
            setContent {
                Themed(pointing = pointing) {
                    Column(Modifier.height(300.dp).verticalScroll(list)) {
                        Swipeable(true, { did += "left" }, { did += "right" }) { Card(onClick = { did += "pressed" }) { Text("Tide tables") } }
                        Box(Modifier.height(900.dp))
                    }
                }
            }
            val card = onNode(hasText("Tide tables") and hasClickAction()); val at = card.fetchSemanticsNode().boundsInRoot
            fun stays() = assertEquals(at, card.fetchSemanticsNode().boundsInRoot, "$pointing: it stands where it was")
            for (by in listOf(Offset(40f, 0f), Offset(-40f, 0f))) card.performTouchInput { down(center); repeat(7) { moveBy(by) }; if (pointing == Pointing.Pointer) stays(); up() }
            waitForIdle()
            if (pointing == Pointing.Touch) { assertEquals(listOf("right", "left"), did); return@runSkikoComposeUiTest }
            // The mouse, sideways and a little way down, ending over the same card.
            for (by in listOf(Offset(40f, 0f), Offset(-40f, 0f), Offset(0f, 2f))) {
                card.performMouseInput { moveTo(center); press(); repeat(6) { moveBy(by) }; stays(); release() }
                waitForIdle(); stays()
            }
            // Two fingers on a touchpad come as a wheel that turns sideways.
            card.performMouseInput { moveTo(center); repeat(5) { scroll(20f, ScrollWheel.Horizontal) } }; waitForIdle(); stays()
            assertEquals(emptyList(), did)
            // A hand that stirs a little as it presses has pressed.
            card.performMouseInput { moveTo(center); press(); moveBy(Offset(3f, 2f)); release(); exit() }; waitForIdle()
            assertEquals(listOf("pressed"), did)
            // A finger on a laptop's screen still scrolls the list by the card.
            card.performTouchInput { down(center); repeat(5) { moveBy(Offset(0f, -20f)) }; up() }; waitForIdle()
            assertTrue(list.value > 0); assertEquals(listOf("pressed"), did)
        }
    }

    @Test fun `under a pointer a sheet isn't dragged away, and Escape or a press outside closes it`() {
        for (byKey in listOf(true, false)) runSkikoComposeUiTest(Size(900f, 700f), Density(1f)) {
            var open by mutableStateOf(true)
            setContent { Themed(pointing = Pointing.Pointer) { Sheet(open, { open = false }, title = "Order", wide = true) { Text("By name", Modifier.height(200.dp)) } } }
            waitForIdle()
            val words = onNode(hasText("By name")); val at = words.fetchSemanticsNode().boundsInRoot
            words.performTouchInput { down(center); repeat(8) { moveBy(Offset(0f, 40f)) }; up() }
            words.performMouseInput { moveTo(center); press(); repeat(8) { moveBy(Offset(0f, 20f)) }; release() }
            waitForIdle()
            assertTrue(open); assertEquals(at, words.fetchSemanticsNode().boundsInRoot)
            if (byKey) onNode(isRoot()).performKeyInput { pressKey(Key.Escape) } else onNode(isRoot()).performMouseInput { click(Offset(10f, 10f)) }
            waitForIdle(); assertTrue(!open, "closed by ${if (byKey) "Escape" else "a press outside"}")
        }
    }

    @Test fun `under a pointer the menu opens where it was asked, with one list, and under a finger it is a sheet`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(600f, 700f), Density(1f)) {
            var chosen = ""
            setContent {
                Themed(pointing = pointing) {
                    val m = rememberMenu()
                    Box(Modifier.fillMaxWidth().height(700.dp)) {
                        Box(Modifier.padding(start = 200.dp, top = 100.dp).width(200.dp).height(60.dp).opensMenu(m)) { Text("Card") }
                        Menu(m, listOf(MenuItem("Rename", { chosen = "rename" }), MenuItem("Model", { chosen = "model" }, shortcut = "Ctrl+M")), title = "Card")
                    }
                }
            }
            onNode(hasText("Card")).performMouseInput { rightClick(Offset(30f, 20f)) }
            waitForIdle()
            // The row as pressed (the merged node: the whole row, not its words).
            val r = onAllNodes(hasText("Rename") and hasClickAction())[0].fetchSemanticsNode().boundsInRoot
            if (pointing == Pointing.Pointer) {
                assertTrue(r.left in 200f..280f && r.top in 100f..180f, "at the press point: $r")
                assertTrue(onAllNodes(hasText("Ctrl+M"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty(), "the shortcut is shown")
                assertTrue(r.height < 48f, "smaller rows under a pointer: ${r.height}")
            } else {
                assertTrue(r.top > 350f, "a sheet from below: $r")
                assertTrue(r.height >= 48f, "a finger's rows: ${r.height}")
            }
            onAllNodes(hasText("Model"), useUnmergedTree = true)[0].performClick()
            waitForIdle()
            assertEquals("model", chosen)
        }
    }

    @Test fun `the line between panes moves by a drag and by keys, its handle 8 wide under a mouse and 48 under a finger`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(600f, 300f), Density(1f)) {
            var moved = 0f
            var rested = 0
            var beside = 0
            setContent {
                Themed(pointing = pointing) {
                    Row(Modifier.fillMaxWidth().height(200.dp)) {
                        Box(Modifier.width(150.dp).fillMaxHeight().clickable { beside++ })
                        PaneDivider({ moved += it.value }, "Width of the list", onLetGo = { rested++ })
                        Box(Modifier.weight(1f).fillMaxHeight().testTag("next").clickable { beside++ })
                    }
                }
            }
            val handle = onNode(hasContentDescription("Width of the list"), useUnmergedTree = true)
            val size = handle.fetchSemanticsNode().size
            if (pointing == Pointing.Pointer) {
                assertEquals(8, size.width); assertEquals(200, size.height, "the whole line is the handle")
                handle.performMouseInput { moveTo(center); press(); repeat(8) { moveBy(Offset(-10f, 0f)) }; release() }
            } else {
                assertEquals(48, size.width); assertEquals(48, size.height, "the grip alone: beside it the panes are pressed as ever")
                assertEquals(151f, onNodeWithTag("next").fetchSemanticsNode().boundsInRoot.left, "the line takes one unit of the room")
                // Taken hold of where the grip reaches over the pane before the line and over the one after it.
                for (at in listOf(4f, 44f)) {
                    val was = moved
                    handle.performTouchInput { down(Offset(at, 24f)); repeat(8) { moveBy(Offset(-10f, 0f)) }; up() }
                    assertTrue(moved < was - 40f, "dragged by a finger from $at: $was, $moved")
                }
                onRoot().performTouchInput { click(Offset(140f, 20f)); click(Offset(165f, 180f)) }
                assertEquals(2, beside, "above and below the grip a finger reaches the panes")
            }
            waitForIdle()
            assertTrue(moved < -40f && rested > 0, "dragged: $moved, at rest $rested")
            val before = moved
            handle.requestFocus()
            handle.performKeyInput { pressKey(androidx.compose.ui.input.key.Key.DirectionRight) }
            assertEquals(before + Metrics.dragStep.value, moved, "a key moves it a step")
        }
    }

    @Test fun `a picture grows to six times and no further, by presses, the wheel and the caller's keys`() {
        val zoom = Zoom()
        zoom.by(100f); assertEquals(6f, zoom.scale)
        zoom.by(0.001f); assertEquals(1f, zoom.scale); assertEquals(Offset.Zero, zoom.offset)
        runSkikoComposeUiTest(Size(400f, 300f), Density(1f)) {
            setContent { Themed(pointing = Pointing.Pointer) { ZoomablePicture(swatchPicture(), "A tide table", zoom) } }
            onNode(hasContentDescription("A tide table")).performTouchInput { doubleClick() }
            waitForIdle(); assertEquals(Zoom.PRESSED, zoom.scale, "ordinary print at its own size")
            onNode(hasContentDescription("A tide table")).performTouchInput { doubleClick() }
            waitForIdle(); assertEquals(1f, zoom.scale, "and back")
            onNode(hasContentDescription("A tide table")).performMouseInput { moveTo(center) }
            onRoot().performKeyInput { keyDown(androidx.compose.ui.input.key.Key.CtrlLeft) }
            onNode(hasContentDescription("A tide table")).performMouseInput { repeat(20) { scroll(-1f) } }
            onRoot().performKeyInput { keyUp(androidx.compose.ui.input.key.Key.CtrlLeft) }
            waitForIdle(); assertEquals(6f, zoom.scale)
        }
    }

    @Test fun `a picture made larger is moved by a drag and never out of sight`() {
        val zoom = Zoom()
        runSkikoComposeUiTest(Size(400f, 300f), Density(1f)) {
            setContent { Themed { ZoomablePicture(swatchPicture(), "A tide table", zoom) } }
            fun drag() { onNode(hasContentDescription("A tide table")).performTouchInput { down(center); repeat(20) { moveBy(Offset(50f, 0f)) }; up() }; waitForIdle() }
            drag(); assertEquals(Offset.Zero, zoom.offset, "whole, there is nowhere to go")
            zoom.by(2f); drag(); assertEquals(Offset.Zero, zoom.offset, "still narrower than its room")
            // 64 by 40, whole in a place 120 high: 192 wide, six times that 1152, and half of what is over 400 lies at each side.
            zoom.by(3f); drag(); assertEquals(376f, zoom.offset.x, 0.5f)
        }
    }

    @Test fun `read from right to left the line between panes moves to the end side by the same drag, and the scrollbar stands at the end`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(600f, 300f), Density(1f)) {
            var moved = 0f
            setContent { Themed(pointing = pointing, rtl = true) { Row(Modifier.fillMaxWidth().height(200.dp)) { Box(Modifier.width(150.dp).fillMaxHeight()); PaneDivider({ moved += it.value }, "Width of the list") } } }
            val handle = onNode(hasContentDescription("Width of the list"), useUnmergedTree = true)
            handle.performTouchInput { down(center); repeat(8) { moveBy(Offset(-10f, 0f)) }; up() }; waitForIdle()
            assertTrue(moved > 40f, "$pointing: to the left is to the end: $moved")
            val before = moved
            handle.requestFocus(); handle.performKeyInput { pressKey(androidx.compose.ui.input.key.Key.DirectionLeft) }
            assertEquals(before + Metrics.dragStep.value, moved)
        }
        for (rtl in listOf(false, true)) runSkikoComposeUiTest(Size(200f, 100f), Density(1f)) {
            val scroll = androidx.compose.foundation.ScrollState(0)
            setContent { Themed(pointing = Pointing.Pointer, rtl = rtl) { Box(Modifier.width(200.dp).height(100.dp).testTag("list").scrollbar(scroll).verticalScroll(scroll)) { Box(Modifier.width(200.dp).height(400.dp)) } } }
            // 400 of content in 100 of sight: the thumb goes 75 while the content goes 300.
            onNodeWithTag("list").performMouseInput { moveTo(Offset(if (rtl) 4f else 196f, 5f)); press(); repeat(5) { moveBy(Offset(0f, 5f)) }; release() }
            waitForIdle(); assertTrue(scroll.value in 90..110, "rtl $rtl: ${scroll.value}")
        }
    }

    @Test fun `a menu opened with no point of its own opens where the pointer last pressed`() =
        runSkikoComposeUiTest(Size(600f, 500f), Density(1f)) {
            setContent {
                Themed(pointing = Pointing.Pointer) {
                    val m = rememberMenu()
                    // Something that opens the menu from elsewhere, as a long press or another screen's key does.
                    Box(Modifier.fillMaxSize().clickable { m.openAtPoint(null) })
                    Menu(m, listOf(MenuItem("Rename", {})), title = "Card")
                }
            }
            onRoot().performMouseInput { click(Offset(300f, 200f)) }
            waitForIdle()
            val r = onAllNodes(hasText("Rename") and hasClickAction())[0].fetchSemanticsNode().boundsInRoot
            assertTrue(r.left in 295f..340f && r.top in 195f..240f, "at the last press: $r")
        }

    @Test fun `targets are 32dp under a pointer and never under a finger`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(400f, 200f), Density(1f)) {
            setContent { Themed(pointing = pointing) { Row { IconKey(AtlasIcon.Search, {}, label = "Search", shortcut = "Ctrl+F") } } }
            val n = onNode(hasContentDescription("Search")).fetchSemanticsNode()
            val want = if (pointing == Pointing.Pointer) 32 else 48
            assertEquals(want, n.size.height, "$pointing")
        }
    }

    @Test fun `a command's own lines are told from those that only go on`() = runComposeUiTest {
        val laid = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        setContent { Themed { Box(Modifier.width(120.dp)) { CommandBox("node --test harbour/ ferries/ almanac/\nrm tides.txt") } } }
        onNodeWithText("rm tides.txt", substring = true, useUnmergedTree = true).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!(laid)
        val l = laid.single(); val marked = beginnings(l)
        assertTrue(l.lineCount > 2, "it wraps here"); assertEquals(2, marked.size)
        assertEquals(listOf(0, "node --test harbour/ ferries/ almanac/\n".length), marked.map { l.getLineStart(it) })
    }
}
