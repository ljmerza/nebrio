package nebrio.phone

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.text.InputType
import android.util.TypedValue
import android.view.ActionMode
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.withClip
import atlas.AtlasColors
import atlas.Palette
import kotlinx.coroutines.launch
import nebrio.screens.TermSight
import nebrio.screens.apps.CellLook
import nebrio.screens.apps.KeyPress
import nebrio.screens.apps.TermLooking
import nebrio.screens.apps.Vt
import nebrio.talk.TerminalPicture
import nebrio.talk.WordsTalkFrame
import nebrio.window.MouseButton
import nebrio.window.MouseDoes

/**
 * The terminal's colours as Android's ints: the look's words, its command box as the ground and "go" for the cursor and
 * selection; each cell's own colour is the shared [CellLook]'s.
 */
object PhoneTermColours {
    val words: Int get() = Colours.words
    val ground: Int = AtlasColors(Palette()).commandBox.toArgb()
    val mark: Int get() = Colours.go
    /** What was found. */
    val found: Int = AtlasColors(Palette()).yoursNow.toArgb()

    // How strongly a mark lies over a cell (of 255): the letter under it must still be read.
    const val Selected = 0x59
    const val FoundNow = 0x99
    const val FoundElsewhere = 0x4d
    const val Cursor = 0x8c
    /** Words the program asked to be faint: three fifths of their strength. */
    const val Faint = 0x99

    fun shade(colour: Int, strength: Int): Int = (colour and 0x00ffffff) or (strength shl 24)
}

/**
 * The terminal as one sees and touches it. It draws the server's cells as letters, with their colours and the cursor,
 * and tells the core how many fit; the terminal takes on that size only when the person types or asks for it.
 *
 * Writing: a keyboard sends its keys as an xterm would. The phone's own keyboard makes up a letter or a word first;
 * that stands under the cursor meanwhile and is sent in one piece when it is ready ([TerminalTyping]). Pasting goes by
 * way of the core, which has a question if there are several lines.
 *
 * Touching: hold (as long as Android is set to) to pick a word, and drag to pick more; what is copied is marked as
 * sensitive. A drag alone moves back through what has gone by, or acts as the wheel for a program that wants the mouse,
 * or moves sideways if the lines are longer than the phone is wide. An address pressed opens after a question.
 */
@SuppressLint("ViewConstructor")
class TerminalCanvasView(context: Context, private val sight: TermSight, private val clipboard: PhoneClipboard, /** Plain and bold. */ private val faces: Pair<Typeface, Typeface>) : View(context) {
    /** What both apps' terminals keep and do alike: the emulator, the selection, looking back, what a key does. */
    val look: TermLooking = sight.look
    private val link = sight.link
    val vt: Vt get() = look.vt
    /** What the on-screen keyboard believes it edits. */
    private val typing = TerminalTyping(::send, { k -> look.key(KeyPress(k), link, ::copySelection, ::paste) }, ::paste, { vt.cols })
    /** Letters the input method is still composing: drawn at the cursor, not yet sent. */
    val composing: String get() = typing.composing
    private var mode: ActionMode? = null
    private var selecting = false
    private var scrollRest = 0f
    private var sideRest = 0f

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = faces.first
        textSize = sized(sight.textSize)
    }
    private val fill = Paint()
    /** [n] in the person's size of text, never below [LeastText]. */
    private fun sized(n: Int) = maxOf(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, n.toFloat(), resources.displayMetrics), LeastText * resources.displayMetrics.density)
    private var size = sight.textSize
    /** Another size of its text: other cells, so another size of terminal. */
    fun textSize(n: Int) { if (n == size) return; size = n; paint.textSize = sized(n); measure(); tellSize(width, height); invalidate() }

    /** A cell, measured once for each size of text, with the plain face: the bold one is exactly as wide. A row is as high as [TermLooking.rowOfText] says. */
    var cellSpan = 0f; private set
    var cellHeight = 0f; private set
    private var baseline = 0f
    private fun measure() {
        paint.typeface = faces.first
        cellSpan = paint.measureText("M")
        cellHeight = TermLooking.rowOfText(paint.textSize)
        paint.fontMetrics.let { baseline = (cellHeight - (it.descent - it.ascent)) / 2 - it.ascent }
    }
    /** The size last told to the core. */
    var told: Pair<Int, Int>? = null; private set

    init {
        measure()
        isFocusable = true
        isFocusableInTouchMode = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    /** The core's whole screen: a new one starts afresh; the same again changes nothing. */
    fun take(p: TerminalPicture) {
        if (!sight.take(p)) return
        typing.forget()
        clearSelection()
        changed()
    }

    /** What the terminal wrote. */
    fun feed(s: String) { sight.feed(s); changed() }

    private fun changed() {
        contentDescription = nebrio.talk.WordsTalkPages.terminalSpoken(vt.lines().filter { it.isNotBlank() }.takeLast(3).joinToString(". "))
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        tellSize(w, h)
    }

    fun tellSize(w: Int, h: Int) {
        val size = TermLooking.fits(w, h, cellSpan, cellHeight) ?: return
        look.room = (w / cellSpan).toInt().coerceAtLeast(1) to (h / cellHeight).toInt().coerceAtLeast(1)
        if (size != told) { told = size; link.resize(size.first, size.second) }
    }

    override fun onDraw(canvas: Canvas) {
        // Its own place only: the canvas may be the whole window's.
        canvas.clipRect(0, 0, width, height)
        canvas.drawColor(PhoneTermColours.ground)
        val wide = cellSpan
        // Only what is in sight, sideways too.
        val columns = look.side..look.side + (width / wide).toInt()
        for (y in 0 until look.rowsShown) {
            val row = look.firstShown + y
            val line = vt.row(row) ?: continue
            for (col in columns.first..minOf(columns.last, line.size - 1)) drawCell(canvas, line, Vt.Cell(row, col), (col - look.side) * wide, y * cellHeight)
        }
        val y = vt.history.size + vt.y - look.firstShown
        if (vt.cursorVisible && y in 0 until look.rowsShown) drawCursor(canvas, (vt.x - look.side) * wide, y * cellHeight)
    }

    /** One cell: its ground, the marks that lie on it, its letter. */
    private fun drawCell(canvas: Canvas, line: Vt.Line, at: Vt.Cell, x: Float, y: Float) {
        val i = at.col
        val attr = line.attr[i]
        val own = CellLook.of(line.fg[i], line.bg[i], attr, PhoneTermColours.words, PhoneTermColours.ground)
        own.ground?.let { shade(canvas, x, y, it) }
        if (look.isSelected(at)) shade(canvas, x, y, PhoneTermColours.shade(PhoneTermColours.mark, PhoneTermColours.Selected))
        look.found(at)?.let { now -> shade(canvas, x, y, PhoneTermColours.shade(PhoneTermColours.found, if (now) PhoneTermColours.FoundNow else PhoneTermColours.FoundElsewhere)) }
        val letter = line.text[i]
        if (letter.isBlank() || attr and Vt.Hidden != 0) return
        val colour = if (own.faded) PhoneTermColours.shade(own.words, PhoneTermColours.Faint) else own.words
        write(canvas, letter, x, y, colour, attr, underlined = attr and Vt.Underline != 0 || line.link(i) != null)
    }

    /** The cursor over its cell, or in its place the letters still being composed. */
    private fun drawCursor(canvas: Canvas, x: Float, y: Float) =
        if (composing.isEmpty()) shade(canvas, x, y, PhoneTermColours.shade(PhoneTermColours.mark, PhoneTermColours.Cursor))
        else write(canvas, composing, x, y, PhoneTermColours.mark, attr = 0, underlined = true)

    private fun shade(canvas: Canvas, x: Float, y: Float, colour: Int) { fill.color = colour; canvas.drawRect(x, y, x + cellSpan, y + cellHeight, fill) }

    private fun write(canvas: Canvas, words: String, x: Float, y: Float, colour: Int, attr: Int, underlined: Boolean) {
        paint.color = colour
        paint.typeface = if (attr and Vt.Bold != 0) faces.second else faces.first
        paint.textSkewX = if (attr and Vt.Italic != 0) Slant else 0f
        paint.isUnderlineText = underlined
        paint.isStrikeThruText = attr and Vt.Strike != 0
        if (!TermLooking.fillsItsCell(words)) return canvas.drawText(words, x, y + baseline, paint)
        canvas.withClip(0f, y, width.toFloat(), y + cellHeight) { drawText(words, x, y + baseline, paint) }
    }

    // ---- keys

    override fun onFocusChanged(gained: Boolean, direction: Int, previous: Rect?) {
        super.onFocusChanged(gained, direction, previous)
        link.keysTo(if (gained) nebrio.model.device.KeysTo.Terminal else nebrio.model.device.KeysTo.Window)
    }

    override fun onCheckIsTextEditor(): Boolean = true

    override fun onCreateInputConnection(out: EditorInfo): InputConnection {
        // No suggestions, no learning (what is typed here may be a secret), no full-screen editor in landscape.
        out.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        out.imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or EditorInfo.IME_ACTION_NONE or
            EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        out.initialSelStart = typing.before.length
        out.initialSelEnd = typing.before.length
        return TerminalInput(this, typing)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean = key(event) || super.onKeyDown(keyCode, event)

    /** A key as the terminal takes it; false when it isn't one (the system's own: volume, back). */
    fun key(event: KeyEvent): Boolean {
        val k = pressOf(event) ?: return false
        return look.key(k, link, ::copySelection, ::paste).also { if (it) { typing.pressed(k); shown() } }
    }

    private fun send(bytes: String) {
        look.send(bytes, link)
        shown()
    }

    /** The on-screen keyboard did something: what it composes is drawn, or goes. */
    internal fun typed() = shown()

    /** Drawn again; the copying menu goes with the selection it was for. */
    private fun shown() { if (look.selected == null) endMenu(); invalidate() }
    private fun endMenu() { mode?.finish(); mode = null; selecting = false }

    fun copySelection() {
        look.selectedText()?.let { clipboard.copy(it, sensitive = true) }
        clearSelection()
    }

    fun paste() = paste(clipboard.text())
    private fun paste(words: String?) { typing.forget(); look.paste(words, link); invalidate() }

    fun selectAll() { look.selectAll(); startMenu(); invalidate() }

    fun clearSelection() { look.clearSelection(); endMenu(); invalidate() }

    // ---- touch

    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent) = true
        override fun onSingleTapUp(e: MotionEvent): Boolean {
            clearSelection()
            if (vt.address(cellAt(e.x, e.y))?.let(link::link) == true) return true
            requestFocus()
            context.getSystemService(InputMethodManager::class.java)?.showSoftInput(this@TerminalCanvasView, 0)
            return true
        }
        override fun onLongPress(e: MotionEvent) {
            look.selectWord(cellAt(e.x, e.y)); selecting = true
            performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
            startMenu()
            invalidate()
        }
        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
            if (selecting) return false
            scrollRest += dy; sideRest += dx
            val rows = (scrollRest / cellHeight).toInt()
            if (rows != 0) {
                scrollRest -= rows * cellHeight
                val at = cellAt(e2.x, e2.y)
                val turned = look.back == 0 && look.rowOnScreen(at)?.let { r -> (0 until Math.abs(rows)).all { link.mouse(if (rows < 0) MouseDoes.WheelUp else MouseDoes.WheelDown, MouseButton.None, at.col, r, false) } } == true
                if (!turned) look.lookBack(-rows)
                invalidate()
            }
            val cols = (sideRest / cellSpan).toInt()
            if (cols != 0) { sideRest -= cols * cellSpan; look.lookSide(cols); invalidate() }
            return true
        }
    })

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (selecting && e.actionMasked == MotionEvent.ACTION_MOVE) { look.head = cellAt(e.x, e.y); invalidate(); return true }
        if (selecting && e.actionMasked == MotionEvent.ACTION_UP) { selecting = false; mode?.invalidateContentRect(); return true }
        return gestures.onTouchEvent(e) || super.onTouchEvent(e)
    }

    fun cellAt(x: Float, y: Float): Vt.Cell = look.cellAt(x, y, cellSpan, cellHeight)

    private fun startMenu() {
        mode?.finish()
        mode = startActionMode(object : ActionMode.Callback2() {
            override fun onCreateActionMode(m: ActionMode, menu: Menu): Boolean {
                menu.add(0, 1, 0, WordsTalkFrame.menuCopy); menu.add(0, 2, 1, nebrio.talk.WordsTalkPages.paste); menu.add(0, 3, 2, nebrio.talk.WordsTalkPages.selectAll)
                return true
            }
            override fun onPrepareActionMode(m: ActionMode, menu: Menu) = false
            override fun onActionItemClicked(m: ActionMode, item: MenuItem): Boolean {
                when (item.itemId) {
                    1 -> copySelection()
                    2 -> { clearSelection(); paste() }
                    3 -> { look.selectAll(); invalidate(); return true }
                }
                m.finish()
                return true
            }
            override fun onDestroyActionMode(m: ActionMode) { if (mode === m) mode = null }
            override fun onGetContentRect(m: ActionMode, view: View, outRect: Rect) {
                val s = look.selected ?: return
                val top = ((s.first.row - look.firstShown) * cellHeight).toInt().coerceAtLeast(0)
                outRect.set(0, top, width, (top + cellHeight).toInt())
            }
        }, ActionMode.TYPE_FLOATING)
    }

    companion object {
        /** A key event as the terminal needs it (a named key, or the character typed, with its modifiers). */
        fun pressOf(e: KeyEvent): KeyPress? {
            // By the numbers Android gives its keys, the lowest first.
            val named = when (e.keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> KeyPress.Named.Up
                KeyEvent.KEYCODE_DPAD_DOWN -> KeyPress.Named.Down
                KeyEvent.KEYCODE_DPAD_LEFT -> KeyPress.Named.Left
                KeyEvent.KEYCODE_DPAD_RIGHT -> KeyPress.Named.Right
                KeyEvent.KEYCODE_TAB -> KeyPress.Named.Tab
                KeyEvent.KEYCODE_ENTER -> KeyPress.Named.Enter
                KeyEvent.KEYCODE_DEL -> KeyPress.Named.Backspace
                KeyEvent.KEYCODE_PAGE_UP -> KeyPress.Named.PageUp
                KeyEvent.KEYCODE_PAGE_DOWN -> KeyPress.Named.PageDown
                KeyEvent.KEYCODE_ESCAPE -> KeyPress.Named.Escape
                KeyEvent.KEYCODE_FORWARD_DEL -> KeyPress.Named.Delete
                KeyEvent.KEYCODE_MOVE_HOME -> KeyPress.Named.Home
                KeyEvent.KEYCODE_MOVE_END -> KeyPress.Named.End
                KeyEvent.KEYCODE_INSERT -> KeyPress.Named.Insert
                in KeyEvent.KEYCODE_F1..KeyEvent.KEYCODE_F12 -> KeyPress.Named.entries[KeyPress.Named.F1.ordinal + (e.keyCode - KeyEvent.KEYCODE_F1)]
                KeyEvent.KEYCODE_NUMPAD_ENTER -> KeyPress.Named.Enter
                else -> null
            }
            val ctrl = e.isCtrlPressed; val alt = e.isAltPressed; val shift = e.isShiftPressed; val meta = e.isMetaPressed
            if (named != null) return KeyPress(named, null, ctrl, alt, shift, meta)
            // The character the key types without Ctrl and Alt (Ctrl+C is "c" with Ctrl, as the terminal needs it).
            val plain = e.getUnicodeChar(e.metaState and (KeyEvent.META_CTRL_MASK or KeyEvent.META_ALT_MASK or KeyEvent.META_META_MASK).inv())
            if (plain == 0 || plain and KeyCharacterMapCombining != 0) return null
            return KeyPress(null, plain, ctrl, alt, shift, meta)
        }
        /** In dp: below it a letter is about a millimetre high on any phone, and can't be read. */
        private const val LeastText = 8f
        /** How far letters lean (Android's own measure for a face that has no leaning letters of its own is a quarter; the cells are narrow). */
        private const val Slant = -0.2f
        private const val KeyCharacterMapCombining = android.view.KeyCharacterMap.COMBINING_ACCENT
    }
}

/**
 * The terminal in the screens (Surroundings.terminal): [TerminalCanvasView], fed by the core's terminal: its whole screen
 * first, then what it writes.
 */
@Composable
fun TerminalSurface(sight: TermSight, modifier: Modifier, clipboard: PhoneClipboard) {
    val link = sight.link
    val held = remember(sight) { arrayOfNulls<TerminalCanvasView>(1) }
    val size = sight.textSize
    val drawn = sight.drawn
    AndroidView(
        factory = { c -> TerminalCanvasView(c, sight, clipboard, AndroidFonts.monoFaces(c.assets)).also { held[0] = it; it.take(link.picture.value) } },
        modifier = modifier,
        update = { v -> held[0] = v; v.textSize(size); if (drawn >= 0) v.invalidate() },
    )
    LaunchedEffect(sight) {
        launch { link.picture.collect { p -> held[0]?.take(p) } }
        link.output.collect { s -> held[0]?.feed(s) }
    }
    DisposableEffect(sight) { onDispose { link.keysTo(nebrio.model.device.KeysTo.Window) } }
}
