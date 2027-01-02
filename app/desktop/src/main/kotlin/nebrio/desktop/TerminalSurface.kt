package nebrio.desktop

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.focusable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.awt.awtEventOrNull
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.nativeKeyCode
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.utf16CodePoint
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.areAnyPressed
import androidx.compose.ui.input.pointer.isAltPressed
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.isPrimaryPressed
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.isShiftPressed
import androidx.compose.ui.input.pointer.isTertiaryPressed
import androidx.compose.ui.input.pointer.onPointerEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.sp
import atlas.Atlas
import java.awt.Toolkit
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.awt.event.KeyEvent
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import nebrio.model.device.KeysTo
import nebrio.screens.TermSight
import nebrio.screens.apps.CellLook
import nebrio.screens.apps.KeyPress
import nebrio.screens.apps.TermLooking
import nebrio.screens.apps.Vt
import nebrio.window.MouseButton
import nebrio.window.MouseDoes

/** Tells a double press (a word) from two: the second on the same cell, within the time the person has set in the system ([within]). */
private class Presses(private val within: Long) {
    private var last: Pair<Vt.Cell, Long>? = null
    fun isDouble(at: Vt.Cell, now: Long): Boolean = (last?.let { (cell, then) -> cell == at && now - then in 0..within } == true).also { last = at to now }
}

/** The system's own time between the presses of a double one; null where it says none (and in a test, which has no screen). */
private fun doublePressMillis(): Long? = try { (Toolkit.getDefaultToolkit().getDesktopProperty("awt.multiClickInterval") as? Int)?.toLong() } catch (_: java.awt.AWTError) { null }

/**
 * The terminal's cells, drawn as the computer's terminal shows them, fed by its channel: the
 * whole screen first, then what it writes. A press puts the keys into it, and Ctrl+Shift+K gives them back to the window
 * ([onKeys] is told whose they are). The mouse is the program's where it asked for it; otherwise, and with Shift, it
 * selects (drag, a double press for a word, Shift to extend) and the wheel looks back, with Shift sideways. Ctrl+Shift+C
 * or ⌘C copies, Ctrl+Shift+V or ⌘V pastes (the core asks before several lines), Ctrl+Shift+F or ⌘F finds; a press on an
 * address asks before it is opened (with Ctrl where the mouse is the program's), a press of the second button has a menu,
 * and Ctrl with the wheel changes the size of its text. The size the window has is told to the core, which sends it only
 * when the person types or takes it: watching changes nothing. What a program asks its terminal (`ESC[6n`, `ESC[c`) is
 * answered on the computer and never from here.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TerminalSurface(sight: TermSight, modifier: Modifier, clipboard: nebrio.platform.Clipboard, system: SystemKind, onKeys: (Boolean) -> Unit = {}) {
    val link = sight.link
    val look = sight.look
    val usual = LocalViewConfiguration.current.doubleTapTimeoutMillis
    val presses = remember(sight) { Presses(doublePressMillis() ?: usual) }
    val focus = remember { FocusRequester() }
    val away = LocalFocusManager.current
    // A row is a whole number of pixels high, as on the phone: a part of one would be rounded by the measurer to one side or the other, and lines from row to row would part.
    val high = with(androidx.compose.ui.platform.LocalDensity.current) { TermLooking.rowOfText(sight.textSize.sp.toPx()).toSp() }
    val style = Atlas.type.code.copy(color = Atlas.colors.words, fontSize = sight.textSize.sp, lineHeight = high)
    val colours = TerminalColours(Atlas.colors.words, Atlas.colors.commandBox, Atlas.colors.go, Atlas.colors.yoursNow)
    // Rows of a large window, twice over: those that didn't change needn't be measured again.
    val measurer = rememberTextMeasurer(cacheSize = 256)
    // The width as the letters stand in a long run: one letter's is rounded, and a run would drift from its columns.
    val cellPx = remember(style) { measurer.measure("M".repeat(100), style).let { Size((it.getLineRight(0) / 100).coerceAtLeast(1f), it.size.height.toFloat().coerceAtLeast(1f)) } }
    val cell = rememberUpdatedState(cellPx)
    // Whether the keys go to the program: only while the person is in it.
    var focused by remember { mutableStateOf(false) }
    var place by remember { mutableStateOf(IntSize.Zero) }
    look.mac = system == SystemKind.Mac
    fun cellAt(p: Offset) = look.cellAt(p.x, p.y, cell.value.width, cell.value.height)
    fun copy() { look.selectedText()?.let(clipboard::copy) }
    fun paste(words: String?) { look.paste(words, link); sight.changed() }

    LaunchedEffect(sight) {
        // Both on this one thread, in the order they come: a new whole screen, then what is written after it.
        launch { link.picture.collect { sight.take(it) } }
        launch { link.output.collect { sight.feed(it) } }
    }
    LaunchedEffect(place, cellPx) {
        if (place.width <= 0 || place.height <= 0) return@LaunchedEffect
        look.room = (place.width / cellPx.width).toInt().coerceAtLeast(1) to (place.height / cellPx.height).toInt().coerceAtLeast(1)
        TermLooking.fits(place.width, place.height, cellPx.width, cellPx.height)?.let { (cols, rows) -> link.resize(cols, rows) }
        sight.changed()
    }
    // A question over the terminal was answered, or the finding put away: the keys go into it again.
    // The question's box holds the keys until it has gone, so it is asked for until then.
    LaunchedEffect(sight.focusAsked) { if (sight.focusAsked > 0) for (n in 0 until 40) { runCatching { focus.requestFocus() }; if (focused) break; delay(25) } }
    DisposableEffect(sight) { onDispose { onKeys(false); link.keysTo(KeysTo.Window) } }

    Canvas(
        modifier
            .testTag("terminal-surface")
            .semantics { sight.drawn; contentDescription = sight.alone { look.vt.lines() }.joinToString("\n").trimEnd() }
            .clipToBounds()
            .onSizeChanged { place = it }
            .focusRequester(focus)
            .onFocusChanged { if (focused != it.isFocused) { focused = it.isFocused; link.keysTo(if (focused) KeysTo.Terminal else KeysTo.Window); onKeys(focused) } }
            .focusable()
            .onKeyEvent { e ->
                val awt = e.awtEventOrNull
                val press = keyPressOf(
                    down = e.type == KeyEventType.KeyDown, typed = awt?.id == KeyEvent.KEY_TYPED,
                    named = named(e.key), keyCode = awt?.keyCode ?: e.key.nativeKeyCode, char = e.utf16CodePoint,
                    ctrl = e.isCtrlPressed, alt = e.isAltPressed, shift = e.isShiftPressed, meta = e.isMetaPressed, system = system,
                ) ?: return@onKeyEvent false
                look.key(press, link, ::copy, { paste(clipboard.text()) }, find = { sight.finding = true }, leave = { away.clearFocus() }).also { if (it) sight.changed() }
            }
            .pointerInput(sight) {
                awaitPointerEventScope {
                    var hovered: Vt.Cell? = null
                    while (true) {
                        val ev = awaitPointerEvent()
                        val c = ev.changes.firstOrNull() ?: continue
                        val mods = ev.keyboardModifiers
                        val at = cellAt(c.position)
                        fun program(does: MouseDoes, button: MouseButton, to: Vt.Cell = at): Boolean =
                            look.rowOnScreen(to)?.let { row -> link.mouse(does, button, to.col, row, mods.isShiftPressed, mods.isAltPressed, mods.isCtrlPressed) } == true
                        if (ev.type == PointerEventType.Move && !ev.buttons.areAnyPressed) { if (at != hovered) { hovered = at; program(MouseDoes.Move, MouseButton.None) }; continue }
                        if (ev.type != PointerEventType.Press) continue
                        focus.requestFocus()
                        val button = if (ev.buttons.isSecondaryPressed) MouseButton.Right else if (ev.buttons.isTertiaryPressed) MouseButton.Middle else MouseButton.Left
                        val address = look.vt.address(at)
                        if (button == MouseButton.Left && mods.isCtrlPressed && address != null && link.link(address)) continue
                        if (program(MouseDoes.Press, button)) {
                            var last = at
                            while (true) {
                                val m = awaitPointerEvent()
                                val now = m.changes.firstOrNull()?.let { cellAt(it.position) } ?: last
                                if (!m.buttons.areAnyPressed) { program(MouseDoes.Release, button, now); break }
                                if (now != last) { last = now; program(MouseDoes.Move, button, now) }
                            }
                            continue
                        }
                        if (button == MouseButton.Middle) {
                            // What is selected anywhere on the system, where it keeps that apart (X11's primary).
                            paste(try { Toolkit.getDefaultToolkit().systemSelection?.getData(DataFlavor.stringFlavor) as? String } catch (_: Exception) { null })
                            continue
                        }
                        if (button == MouseButton.Right) continue // the menu's
                        val double = presses.isDouble(at, c.uptimeMillis)
                        if (mods.isShiftPressed && look.anchor != null) look.head = at
                        else if (double) look.selectWord(at)
                        else { look.clearSelection(); look.anchor = at }
                        sight.changed()
                        // Only a drag to another cell selects: a hand that shakes over one cell selects nothing, and
                        // leaves a word chosen by a double press whole.
                        var last = at
                        while (true) {
                            val m = awaitPointerEvent()
                            if (!m.buttons.isPrimaryPressed) break
                            val now = m.changes.firstOrNull()?.let { cellAt(it.position) } ?: break
                            if (now != last) { last = now; look.head = now; sight.changed() }
                        }
                        if (address != null && look.selected == null) link.link(address)
                        // A selection is also the system's own selection where there is one (X11's primary, pasted by the middle button).
                        look.selectedText()?.let { t -> try { Toolkit.getDefaultToolkit().systemSelection?.setContents(StringSelection(t), null) } catch (_: Exception) { } }
                    }
                }
            }
            .onPointerEvent(PointerEventType.Scroll) { e ->
                val c = e.changes.firstOrNull() ?: return@onPointerEvent
                val d = c.scrollDelta
                val mods = e.keyboardModifiers
                val at = cellAt(c.position)
                val steps = d.y.roundToInt().let { if (it == 0 && d.y != 0f) (if (d.y > 0) 1 else -1) else it }
                when {
                    mods.isCtrlPressed -> if (steps != 0) sight.resizeText(sight.textSize - steps.coerceIn(-1, 1))
                    mods.isShiftPressed || d.x != 0f -> look.lookSide(((if (d.x != 0f) d.x else d.y) * ColumnsANotch).roundToInt())
                    // Looked back already: the wheel goes on looking, whatever the program asked for.
                    look.back == 0 && look.rowOnScreen(at)?.let { row -> (0 until abs(steps).coerceAtMost(NotchesAtOnce)).all { link.mouse(if (steps < 0) MouseDoes.WheelUp else MouseDoes.WheelDown, MouseButton.None, at.col, row, false, mods.isAltPressed) } } == true -> Unit
                    else -> look.lookBack(-steps * RowsANotch)
                }
                sight.changed()
            },
    ) {
        sight.drawn
        sight.alone { drawCells(look, measurer, style, cellPx, colours) }
    }
}

/** The surface's colours: the look's words and command box, its "go" for the selection and cursor, and the terminal's own ([CellLook]). */
class TerminalColours(val words: Color, val ground: Color, val mark: Color, /** What was found. */ val found: Color)

private fun DrawScope.drawCells(look: TermLooking, measurer: TextMeasurer, style: TextStyle, cell: Size, k: TerminalColours) {
    drawRect(k.ground)
    val vt = look.vt
    val first = look.firstShown
    val words = k.words.toArgb(); val ground = k.ground.toArgb()
    val left = look.side * cell.width
    for (r in 0 until look.rowsShown) {
        val row = first + r
        val l = vt.row(row) ?: continue
        val top = r * cell.height
        var i = 0
        while (i < l.size) {
            // A run of cells drawn alike, as one piece of text; a wide character alone, so every cell keeps its column.
            val start = i
            val a = l.attr[i]; val f = l.fg[i]; val b = l.bg[i]
            val wide = i + 1 < l.size && l.text[i + 1].isEmpty()
            val inSel = look.isSelected(Vt.Cell(row, i))
            val found = look.found(Vt.Cell(row, i)); val linked = l.link(i) != null
            i++
            if (!wide) while (i < l.size && l.attr[i] == a && l.fg[i] == f && l.bg[i] == b && l.text[i].isNotEmpty() && !(i + 1 < l.size && l.text[i + 1].isEmpty()) &&
                look.isSelected(Vt.Cell(row, i)) == inSel && look.found(Vt.Cell(row, i)) == found && (l.link(i) != null) == linked) i++
            else i++
            val c = CellLook.of(f, b, a, words, ground)
            val x0 = start * cell.width - left
            // Grounds end on whole pixels: two halves of one would let the ground between two cells through.
            val g0 = kotlin.math.floor(x0); val w = kotlin.math.floor(i * cell.width - left) - g0
            c.ground?.let { drawRect(Color(it), Offset(g0, top), Size(w, cell.height)) }
            if (inSel) drawRect(k.mark.copy(alpha = 0.35f), Offset(g0, top), Size(w, cell.height))
            if (found != null) drawRect(k.found.copy(alpha = if (found) 0.6f else 0.3f), Offset(g0, top), Size(w, cell.height))
            val text = (start until i).joinToString("") { l.text[it] }
            if (text.isBlank() || a and Vt.Hidden != 0) continue
            val span = SpanStyle(
                color = Color(c.words).let { if (c.faded) it.copy(alpha = 0.6f) else it },
                fontWeight = if (a and Vt.Bold != 0) FontWeight.Bold else null,
                fontStyle = if (a and Vt.Italic != 0) FontStyle.Italic else null,
            )
            fun write() = drawText(measurer, text, Offset(x0, top), style.merge(span), softWrap = false, maxLines = 1)
            if (TermLooking.fillsItsCell(text)) clipRect(top = top, bottom = top + cell.height) { write() } else write()
            // The lines are drawn here: the text's own decoration comes and goes with the measurer's cache.
            val thick = (cell.height / 16f).coerceAtLeast(1f)
            fun line(y: Float) = drawRect(span.color, Offset(g0, kotlin.math.floor(top + y)), Size(w, thick))
            if (a and Vt.Underline != 0 || linked) line(cell.height * 0.84f)
            if (a and Vt.Strike != 0) line(cell.height * 0.52f)
        }
    }
    // The cursor: a block over its cell on the screen as it is now.
    val at = vt.history.size + vt.y - first
    if (vt.cursorVisible && at in 0 until look.rowsShown) drawRect(k.mark.copy(alpha = 0.55f), Offset(vt.x * cell.width - left, at * cell.height), cell)
}

/**
 * What a key event is to the terminal: a named key or a combination as it is pressed (Ctrl+C is "c" with Ctrl, not the
 * control character AWT types), characters as typed (layouts, dead keys and input methods included). On Windows, AltGr
 * arrives as Ctrl+Alt: with a character it is typing (`@` on a German layout), never Ctrl+Alt+Q.
 */
internal fun keyPressOf(down: Boolean, typed: Boolean, named: KeyPress.Named?, keyCode: Int?, char: Int,
                        ctrl: Boolean, alt: Boolean, shift: Boolean, meta: Boolean, system: SystemKind): KeyPress? {
    val altGr = system == SystemKind.Windows && ctrl && alt
    val combo = !altGr && (ctrl || meta || (alt && system != SystemKind.Mac))
    return when {
        down && named != null -> KeyPress(named, null, ctrl, alt, shift, meta)
        down -> if (combo) baseChar(keyCode)?.let { KeyPress(null, it, ctrl, alt, shift, meta) } else null
        typed && !combo -> char.takeIf { it >= 0x20 && it != 0x7f && it != 0xffff }?.let { KeyPress(null, it) }
        else -> null
    }
}

/** The keys with a name of their own. */
private fun named(k: Key): KeyPress.Named? = when (k) {
    Key.Enter, Key.NumPadEnter -> KeyPress.Named.Enter
    Key.Backspace -> KeyPress.Named.Backspace
    Key.Tab -> KeyPress.Named.Tab
    Key.Escape -> KeyPress.Named.Escape
    Key.DirectionUp -> KeyPress.Named.Up
    Key.DirectionDown -> KeyPress.Named.Down
    Key.DirectionLeft -> KeyPress.Named.Left
    Key.DirectionRight -> KeyPress.Named.Right
    Key.MoveHome -> KeyPress.Named.Home
    Key.MoveEnd -> KeyPress.Named.End
    Key.Insert -> KeyPress.Named.Insert
    Key.Delete -> KeyPress.Named.Delete
    Key.PageUp -> KeyPress.Named.PageUp
    Key.PageDown -> KeyPress.Named.PageDown
    Key.F1 -> KeyPress.Named.F1; Key.F2 -> KeyPress.Named.F2; Key.F3 -> KeyPress.Named.F3; Key.F4 -> KeyPress.Named.F4
    Key.F5 -> KeyPress.Named.F5; Key.F6 -> KeyPress.Named.F6; Key.F7 -> KeyPress.Named.F7; Key.F8 -> KeyPress.Named.F8
    Key.F9 -> KeyPress.Named.F9; Key.F10 -> KeyPress.Named.F10; Key.F11 -> KeyPress.Named.F11; Key.F12 -> KeyPress.Named.F12
    else -> null
}

/**
 * The character a key stands for whatever is held (Ctrl+C is "c", not the control character AWT gives). AWT numbers these keys as
 * ASCII numbers what is on them; its other keys have numbers that ASCII gives to other characters, so only these are taken.
 */
internal fun baseChar(code: Int?): Int? =
    code?.takeIf { it in 'A'.code..'Z'.code || it in '0'.code..'9'.code || it < 0x80 && it.toChar() in " ,-./;=[\\]" }?.toChar()?.lowercaseChar()?.code

/** What Windows and Java turn for a notch of the wheel where nobody has set it otherwise. */
private const val RowsANotch = 3
/** Sideways as far as down: a row is 1.4 of the letters' size high, a column 0.6 of it wide. */
private const val ColumnsANotch = 7
/** A program gets each notch by itself; of a wheel spun freely no more than these at a time, or it would go on scrolling after the hand has stopped. */
private const val NotchesAtOnce = 8
