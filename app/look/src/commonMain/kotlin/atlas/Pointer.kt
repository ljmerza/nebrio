package atlas

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.popup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay

// Everything here answers "what does the person point with?" so no screen has to. Under Touch a menu is a sheet
// from below and nothing lights or tips; under Pointer a menu opens where the pointer pressed (or at the piece, by
// its key), keys light under the pointer and tell their name and shortcut, lists get scrollbars, words can be selected.

/** One thing a menu offers. [shortcut] is shown beside it under a pointer (the caller's words, e.g. its key). */
class MenuItem(
    val label: String,
    val onClick: () -> Unit,
    val icon: AtlasIcon? = null,
    val shortcut: String? = null,
    val danger: Boolean = false,
    val enabled: Boolean = true,
    /** A line under the label: what it is now, or why it can't be done. */
    val detail: String? = null,
    /** Set apart from those before it by a line (what can't be undone, last). */
    val apart: Boolean = false,
)

/** Whether a menu is open, and what it opens from. Make one with [rememberMenu]. */
@Stable
class MenuState internal constructor() {
    /** True while the menu is shown. */
    var isOpen by mutableStateOf(false)
        private set
    /** What it opens from, in the pop-up layer: its piece, or a point (a place without size); null: neither is known. */
    internal var from by mutableStateOf<Rect?>(null)
        private set
    internal var layer: OverlayHost? = null
    internal var piece: LayoutCoordinates? = null

    /** Opens the menu at the piece (a long press, a key, or a ⋯ key pressed). */
    fun open() = openAtPoint(null)

    /** Opens the menu at [at], a point in the pop-up layer (from [asksMenu]); null: at the piece. */
    fun openAtPoint(at: Offset?) {
        from = if (at != null) Rect(at, Size.Zero) else layer?.placeOf(piece)
        isOpen = true
    }

    /** Closes it. */
    fun close() {
        isOpen = false
    }
}

/** Remembers a menu's state. */
@Composable
fun rememberMenu(): MenuState {
    val state = remember { MenuState() }
    state.layer = LocalOverlay.current
    return state
}

/**
 * For one menu shared by many pieces (a list's rows): the secondary button, the Menu key or Shift+F10 on this piece
 * call [onAsk] with where to open it, in the pop-up layer's coordinates, for [MenuState.openAtPoint]. Without [button] only the
 * keys do: words that can be marked have the system's own menu under the secondary button.
 */
@Composable
fun Modifier.asksMenu(enabled: Boolean = true, button: Boolean = true, onAsk: (at: Offset) -> Unit): Modifier =
    if (!enabled) this else menuAsked(button) { layer, piece, press -> layer.placeOf(piece)?.let { onAsk(if (press != null) it.topLeft + press else it.bottomLeft) } }

/**
 * Lets the piece open [state]: the secondary mouse button opens it where it was pressed, the Menu key or
 * Shift+F10 opens it at the piece while the piece has focus. A long press (on touch) stays the piece's own
 * `onLongClick = state::open`, so one component has one list of actions whatever it is pressed with.
 */
@Composable
fun Modifier.opensMenu(state: MenuState, enabled: Boolean = true): Modifier =
    if (!enabled) this
    else onGloballyPositioned { state.piece = it }.menuAsked { layer, piece, press -> state.openAtPoint(press?.let { p -> layer.placeOf(piece)?.let { it.topLeft + p } }) }

/** The ways a menu is asked for with a mouse and a keyboard: told where on the piece the secondary button [press]ed, or null for the Menu key and Shift+F10. */
@Composable
private fun Modifier.menuAsked(button: Boolean = true, ask: (layer: OverlayHost, piece: LayoutCoordinates?, press: Offset?) -> Unit): Modifier {
    val layer = LocalOverlay.current ?: return this
    val asked by rememberUpdatedState(ask)
    val piece = remember { arrayOfNulls<LayoutCoordinates>(1) }
    return onGloballyPositioned { piece[0] = it }
        .then(if (!button) Modifier else Modifier.pointerInput(layer) {
            awaitPointerEventScope {
                while (true) {
                    // On the way down to the piece's own children, so that a button in it doesn't take the press first.
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    if (e.type != PointerEventType.Press || !e.buttons.isSecondaryPressed) continue
                    val press = e.changes.firstOrNull() ?: continue
                    press.consume()
                    asked(layer, piece[0], press.position)
                }
            }
        })
        .onKeyEvent {
            val menu = it.type == KeyEventType.KeyDown && (it.key == Key.Menu || it.key == Key.F10 && it.isShiftPressed)
            if (menu) asked(layer, piece[0], null)
            menu
        }
}

/**
 * A menu: one list of [items], drawn as a sheet from below under a finger, or as a small panel where the
 * pointer pressed under a pointer (Up and Down move through it, Escape or a press outside close it).
 */
@Composable
fun Menu(state: MenuState, items: List<MenuItem>, title: String? = null) {
    if (Atlas.pointing == Pointing.Touch) {
        Sheet(state.isOpen, state::close, title = title) {
            if (title != null) Text(title, style = Atlas.type.title, color = Atlas.colors.words, heading = true)
            for (item in items) {
                if (item.apart) Divider(Modifier.padding(vertical = 8.dp))
                MenuRow(item, state, items.any { it.icon != null })
            }
        }
    } else {
        PointerMenu(state, items, title)
    }
}

/** [icons]: another row has an icon, so this one's words begin where the others' do. */
@Composable
private fun MenuRow(item: MenuItem, state: MenuState, icons: Boolean, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    val held by heldness(press)
    val pointer = Atlas.pointing == Pointing.Pointer
    val color = if (item.danger) c.stop else c.words
    Row(
        modifier.heightIn(min = Atlas.target).background(c.box.copy(alpha = if (pointer) 0f else c.box.alpha).mix(c.boxHeld, held))
            .disabledAlpha(item.enabled)
            .pressable(source, press, enabled = item.enabled) { state.close(); item.onClick() }
            .padding(horizontal = if (pointer) 10.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val size = if (pointer) 16.dp else 18.dp
        if (item.icon != null) Icon(item.icon, tint = if (item.danger) c.stop else c.go, size = size)
        else if (icons) Spacer(Modifier.width(size))
        Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
            Text(item.label, style = t.body, color = color)
            if (item.detail != null) Text(item.detail, style = t.body, color = c.second)
        }
        if (pointer && item.shortcut != null) Text(item.shortcut, style = t.code, color = c.quiet)
    }
}

@Composable
private fun PointerMenu(state: MenuState, items: List<MenuItem>, title: String?) {
    val c = Atlas.colors
    val keys = remember(items.size) { List(items.size) { FocusRequester() } }
    // The keyboard's walk: what can't be chosen is passed over; first and last, and round.
    var on by remember(state.isOpen) { mutableStateOf(-1) }
    fun walk(from: Int, by: Int) {
        if (items.none { it.enabled }) return
        var i = from
        do { i = (i + by).mod(items.size) } while (!items[i].enabled)
        on = i; runCatching { keys[i].requestFocus() }
    }
    Overlay(state.isOpen, small = true) { p ->
        Box(Modifier.fillMaxSize()) {
            Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClick = state::close).clearAndSetSemantics { })
            // Opened by a long press or by another screen's key it may know of no place: then where the pointer last pressed.
            BoxFrom(state.from ?: Rect(LocalOverlay.current?.lastPress ?: Offset.Zero, Size.Zero)) {
                val scroll = rememberScrollState()
                SolidBoxes {
                    Column(
                        Modifier.width(IntrinsicSize.Max).widthIn(min = 180.dp, max = 360.dp)
                            .graphicsLayer { alpha = p }
                            .background(c.page).border(1.dp, c.outlineStrong)
                            .closeKeys(true, state::close)
                            .onPreviewKeyEvent {
                                if (it.type != KeyEventType.KeyDown) false
                                else when (it.key) {
                                    Key.DirectionDown -> { walk(on, 1); true }
                                    Key.DirectionUp -> { walk(if (on < 0) 0 else on, -1); true }
                                    Key.MoveHome -> { walk(-1, 1); true }
                                    Key.MoveEnd -> { walk(0, -1); true }
                                    else -> false
                                }
                            }
                            .semantics { popup(); if (title != null) paneTitle = title; isTraversalGroup = true; dismiss { state.close(); true } }
                            .focusGroup()
                            .scrollbar(scroll).verticalScroll(scroll)
                            .padding(vertical = 4.dp),
                    ) {
                        items.forEachIndexed { i, item ->
                            if (item.apart) Divider(Modifier.padding(vertical = 4.dp))
                            MenuRow(item, state, items.any { it.icon != null }, Modifier.focusRequester(keys[i]))
                        }
                    }
                }
            }
        }
        LaunchedEffect(Unit) { delay(1); walk(-1, 1) }
    }
}

/**
 * Under a pointer, shows [label] (and [shortcut]) beside the piece after the pointer rests on it
 * [Metrics.tipDelay] ms. Under a finger it does nothing (the name is still there for a screen reader), unless [onTap] is given: then
 * holding the piece shows its name for a moment, and a tap does what a tap on whatever it lies on would.
 */
@Composable
fun Modifier.tip(label: String, shortcut: String? = null, onTap: (() -> Unit)? = null): Modifier {
    val finger = Atlas.pointing != Pointing.Pointer
    if (finger && onTap == null) return this
    val host = LocalOverlay.current ?: return this
    var resting by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    var bounds by remember { mutableStateOf<Rect?>(null) }
    LaunchedEffect(resting) {
        if (resting) { delay(Metrics.tipDelay); shown = true } else shown = false
    }
    var held by remember { mutableStateOf(0) }
    LaunchedEffect(held) { if (held > 0) { shown = true; delay(Metrics.noteStays / 2); shown = false } }
    val tap by rememberUpdatedState(onTap)
    val words by rememberUpdatedState(if (shortcut == null) label else label + "  " + shortcut)
    Overlay(shown, modal = false, small = true) { p ->
        val b = bounds ?: return@Overlay
        val c = Atlas.colors
        Layout(content = {
            SolidBoxes {
                Text(
                    words,
                    Modifier.graphicsLayer { alpha = p }.background(c.boxSeen).border(1.dp, c.outlineStrong)
                        .padding(horizontal = 8.dp, vertical = 4.dp).clearAndSetSemantics { },
                    style = Atlas.type.body, color = c.words,
                )
            }
        }, modifier = Modifier.fillMaxSize()) { ms, cons ->
            val pl = ms[0].measure(Constraints(maxWidth = cons.maxWidth))
            val gap = 4.dp.roundToPx()
            val x = (b.center.x - pl.width / 2f).toInt().coerceIn(0, (cons.maxWidth - pl.width).coerceAtLeast(0))
            val y = if (b.bottom + gap + pl.height <= cons.maxHeight) (b.bottom + gap).toInt() else (b.top - gap - pl.height).toInt().coerceAtLeast(0)
            layout(cons.maxWidth, cons.maxHeight) { pl.place(x, y) }
        }
    }
    return this
        .onGloballyPositioned { co -> host.placeOf(co)?.let { bounds = it } }
        .then(if (finger) Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { held++ }, onTap = { tap?.invoke() }) } else Modifier.pointerInput(Unit) {
            awaitPointerEventScope {
                while (true) {
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    // Only a mouse rests over something; a finger moving across (a swipe) brings no tip.
                    val mouse = e.changes.all { it.type == PointerType.Mouse }
                    when (e.type) {
                        PointerEventType.Enter, PointerEventType.Move -> resting = mouse
                        PointerEventType.Exit, PointerEventType.Press -> resting = false
                    }
                }
            }
        })
}

/** What a scrollbar shows, in pixels: the [whole] of what is scrolled, how much of it is in [view], and where the view begins. */
private class Scrolled(val at: Float, val view: Float, val whole: Float) {
    /** The thumb on a track [track] long: where it begins and how long it is. It is as much of the track as the view is of the whole, but never too short to be taken hold of. */
    fun thumb(track: Float, least: Float): Pair<Float, Float> {
        val long = (track * view / whole).coerceAtLeast(least).coerceAtMost(track)
        return (at / (whole - view)).coerceIn(0f, 1f) * (track - long) to long
    }

    /** How far the content goes while the thumb goes [px]: the whole of its way is the whole of the thumb's. */
    fun byThumb(px: Float, track: Float, least: Float): Float = thumb(track, least).let { (_, long) -> if (long < track) px * (whole - view) / (track - long) else 0f }
}

/** [scrolled] says what there is to show now, or null when everything fits; [by] scrolls the content by so many pixels. */
@Composable
private fun Modifier.scrollbarOf(scrolled: () -> Scrolled?, by: (Float) -> Unit): Modifier {
    if (Atlas.pointing != Pointing.Pointer) return this
    val c = Atlas.colors
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val now by rememberUpdatedState(scrolled)
    val move by rememberUpdatedState(by)
    var held by remember { mutableStateOf(false) }
    var near by remember { mutableStateOf(false) }
    return this
        .drawWithContent {
            drawContent()
            val strip = Metrics.pointerHandle.toPx()
            val (from, long) = (now() ?: return@drawWithContent).thumb(size.height, Metrics.thumbLeast.toPx())
            val lit = held || near
            val left = if (rtl) 0f else size.width - strip
            if (lit) drawRect(c.track.copy(alpha = 0.8f), Offset(left, 0f), Size(strip, size.height))
            val wide = strip * if (lit) 0.7f else 0.4f
            drawRect(if (held) c.words.copy(alpha = 0.7f) else c.outlineStrong, Offset(left + (strip - wide) / 2, from), Size(wide, long))
        }
        .pointerInput(rtl) {
            awaitPointerEventScope {
                while (true) {
                    val e = awaitPointerEvent(PointerEventPass.Initial)
                    val ch = e.changes.firstOrNull() ?: continue
                    val strip = Metrics.pointerHandle.toPx()
                    val over = if (rtl) ch.position.x <= strip else ch.position.x >= size.width - strip
                    when (e.type) {
                        PointerEventType.Press -> held = over && now() != null
                        PointerEventType.Move -> {
                            near = over
                            if (held) now()?.let { move(it.byThumb(ch.position.y - ch.previousPosition.y, size.height.toFloat(), Metrics.thumbLeast.toPx())) }
                        }
                        PointerEventType.Exit -> near = false
                    }
                    // Taken hold of, it keeps every move for itself: the content under it isn't pressed or selected.
                    if (held) ch.consume()
                    if (e.type == PointerEventType.Release) held = false
                }
            }
        }
}

/**
 * Under a pointer, a scrollbar on the end edge of a scrolling column: it shows where the view is and can be
 * dragged. Put it before `verticalScroll(state)` so it sees the window's size. The wheel and a trackpad scroll
 * the column by themselves. Under a finger it adds nothing.
 */
@Composable
fun Modifier.scrollbar(state: ScrollState): Modifier {
    var view by remember { mutableFloatStateOf(0f) }
    return onSizeChanged { view = it.height.toFloat() }
        .scrollbarOf({ if (state.maxValue > 0 && view > 0f) Scrolled(state.value.toFloat(), view, view + state.maxValue) else null }, state::dispatchRawDelta)
}

/** The same for a lazy list; the thumb's size is guessed from the rows on screen. */
@Composable
fun Modifier.scrollbar(state: LazyListState): Modifier = scrollbarOf({
    val seen = state.layoutInfo
    val row = seen.visibleItemsInfo.map { it.size }.average().toFloat() // of no rows: not a number, which is over no view
    val view = (seen.viewportEndOffset - seen.viewportStartOffset).toFloat()
    val whole = row * seen.totalItemsCount
    if (whole > view) Scrolled(state.firstVisibleItemIndex * row + state.firstVisibleItemScrollOffset, view, whole) else null
}, state::dispatchRawDelta)

/**
 * Long words worth taking along (a reply, a diagram's own text): with a pointer any stretch of them can be marked and copied.
 * A finger marks nothing here, since holding it already opens the menu of what it holds, which has "Copy" for the whole.
 */
@Composable
fun MarkToCopy(words: @Composable () -> Unit) = when (Atlas.pointing) {
    Pointing.Pointer -> SelectionContainer(content = words)
    Pointing.Touch -> words()
}

/**
 * The line between two panes, which can be dragged to share the room between them: by the pointer, by a finger, or with
 * Left and Right when it has focus (a step of [Metrics.dragStep]). [onDrag] gets how far, in dp, the line moved to the end
 * side. Under a pointer the whole line is the handle, [Metrics.pointerHandle] wide. Under a finger it is the grip in its
 * middle, [Metrics.fingerHandle] each way: a strip that wide all the way down would cover what stands at both sides.
 */
@Composable
fun PaneDivider(onDrag: (Dp) -> Unit, label: String, modifier: Modifier = Modifier, /** The line rests: a drag ended, or a key moved it. */ onLetGo: () -> Unit = {}) {
    val c = Atlas.colors
    val drag by rememberUpdatedState(onDrag)
    val rest by rememberUpdatedState(onLetGo)
    val density = LocalDensity.current
    // To the right is to the end side only where reading goes that way.
    val end = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    fun step(right: Int): Boolean { drag(Metrics.dragStep * (right * end)); rest(); return true }
    val (source, press) = rememberPress()
    var dragged by remember { mutableStateOf(false) }
    val lit = press.hovered || press.focused || press.pressed || dragged
    val handle = Modifier
        .draggable(
            rememberDraggableState { by -> drag(with(density) { by.toDp() } * end) },
            Orientation.Horizontal,
            interactionSource = source,
            onDragStarted = { dragged = true },
            onDragStopped = { dragged = false; rest() },
        )
        .hoverable(source)
        .focusable(interactionSource = source)
        .onKeyEvent { e ->
            if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
            when (e.key) {
                Key.DirectionLeft -> step(-1)
                Key.DirectionRight -> step(1)
                else -> false
            }
        }
        .semantics { contentDescription = label }
    if (Atlas.pointing == Pointing.Pointer) {
        Box(modifier.width(Metrics.pointerHandle).fillMaxHeight().then(handle), contentAlignment = Alignment.Center) {
            Box(Modifier.width(if (lit) 3.dp else 1.dp).fillMaxHeight().background(if (lit) c.go else c.hairline))
        }
    } else {
        // Over its neighbours, so the grip is taken hold of also where it reaches past the line.
        Box(modifier.zIndex(1f).width(1.dp).fillMaxHeight().background(if (lit) c.go else c.hairline), contentAlignment = Alignment.Center) {
            Box(Modifier.wrapContentSize(unbounded = true).size(Metrics.fingerHandle).then(handle), contentAlignment = Alignment.Center) {
                Box(Modifier.size(12.dp, 32.dp).background(c.boxSeen).border(1.dp, if (lit) c.go else c.outlineStrong), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(2.dp, 16.dp).background(if (lit) c.go else c.outlineStrong))
                }
            }
        }
    }
}
