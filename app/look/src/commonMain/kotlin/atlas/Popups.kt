package atlas

import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.dialog
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.popup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlin.time.TimeSource
import kotlinx.coroutines.delay

/** One thing shown over the app. */
internal class OverlayEntry(val id: Long) {
    var visible by mutableStateOf(true)
    var modal by mutableStateOf(true)
    /** A sheet or a question moves as a whole pane does; a menu, a tip, a small box and a passing note as small things. */
    var small by mutableStateOf(false)
    var content: @Composable (progress: Float) -> Unit by mutableStateOf({ _ -> })
}

/** The layer pop-ups are drawn in. One per [AtlasRoot]. */
class OverlayHost internal constructor() {
    internal val entries = mutableStateListOf<OverlayEntry>()
    private var next = 0L
    internal fun nextId() = next++
    /** Where the layer sits, so a pop-up can open at the place something was pressed. */
    internal var coordinates: LayoutCoordinates? = null
    /** Where the pointer last pressed, in the layer: a menu opened with no point of its own opens there. */
    internal var lastPress: Offset? = null
        set(v) { field = v; opener = null; pressedAt = TimeSource.Monotonic.markNow() }
    /** The piece whose press may open a box next, in the layer: a box opens under it. A key press or another place forgets it. */
    private var opener: Rect? = null
    private var pressedAt = TimeSource.Monotonic.markNow()

    /** Where [piece] stands in the layer; null: it isn't drawn (any more). */
    internal fun placeOf(piece: LayoutCoordinates?): Rect? {
        val l = coordinates?.takeIf { it.isAttached } ?: return null
        return piece?.takeIf { it.isAttached }?.let { Rect(l.localPositionOf(it, Offset.Zero), it.size.toSize()) }
    }

    /** A piece was pressed (by mouse or key): what opens from it opens under it. */
    internal fun openedBy(piece: LayoutCoordinates?) {
        opener = placeOf(piece) ?: return
        pressedAt = TimeSource.Monotonic.markNow()
    }

    /** Where a box opening now belongs: under the piece just pressed, or at the mouse (a point); null: nobody's press opened it. */
    internal fun anchorNow(tall: Float): Rect? {
        if (pressedAt.elapsedNow().inWholeMilliseconds > Metrics.openerCounts) return null
        val o = opener; val p = lastPress
        return if (o != null && (o.height <= tall || p == null)) o else p?.let { Rect(it, Size.Zero) } ?: o
    }
    /** True while a modal pop-up is open (the app behind is dimmed and can't be reached). */
    val blocking: Boolean get() = entries.any { it.modal && it.visible }
    /** Whether a question or sheet opened after [e] is over it. */
    internal fun covered(e: OverlayEntry): Boolean = entries.indexOfLast { it.modal && it.visible } > entries.indexOf(e)
}

internal val LocalOverlay = staticCompositionLocalOf<OverlayHost?> { null }
private val LocalEntry = staticCompositionLocalOf<OverlayEntry?> { null }

/**
 * Moves the cursor into a pop-up as it opens, to [first] or the pane itself, and keeps it there while it is the topmost one
 * open. A question that opens over it, or as it closes, takes the cursor (what is typed can't land behind it, TS-31); when
 * that closes, the cursor is on this one again, so that its keys work.
 */
@Composable
internal fun Modifier.holdsFocus(pane: FocusRequester, first: FocusRequester?): Modifier {
    val host = LocalOverlay.current; val entry = LocalEntry.current
    val covered = host != null && entry != null && host.covered(entry)
    var opened by remember { mutableStateOf(false) }
    LaunchedEffect(covered) {
        if (covered) return@LaunchedEffect
        // What is composed in this frame can't take the cursor before it has been laid out.
        delay(1)
        if (!opened) { opened = true; runCatching { (first ?: pane).requestFocus() }.onFailure { runCatching { pane.requestFocus() } } }
        else if (entry?.visible == true) runCatching { pane.requestFocus() }
    }
    return focusProperties {
        onExit = { if (entry == null || host == null || entry.visible && !host.covered(entry)) cancelFocusChange() }
    }
}

/**
 * The root every screen is drawn in, inside [AtlasTheme]: the page's colour, and a layer above for
 * pop-ups. While a modal pop-up is open the app behind can't be focused or heard by a screen reader.
 */
@Composable
fun AtlasRoot(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val host = remember { OverlayHost() }
    val c = Atlas.colors
    CompositionLocalProvider(LocalOverlay provides host) {
        Box(
            modifier.fillMaxSize().background(c.page).onGloballyPositioned { host.coordinates = it }
                .pointerInput(host) {
                    awaitPointerEventScope {
                        while (true) {
                            val e = awaitPointerEvent(PointerEventPass.Initial)
                            if (e.type == PointerEventType.Press) host.lastPress = e.changes.firstOrNull()?.position
                        }
                    }
                }
                // With the keyboard the last press of the mouse says nothing: the piece the key presses says where.
                .onPreviewKeyEvent { if (it.type == KeyEventType.KeyDown) host.lastPress = null; false },
        ) {
            val blocked = host.blocking
            Box(
                Modifier.fillMaxSize()
                    .then(if (blocked) Modifier.clearAndSetSemantics { }.focusProperties { canFocus = false; onEnter = { cancelFocusChange() } } else Modifier)
                    .focusGroup(),
            ) { content() }
            for (e in host.entries) key(e.id) {
                val p by animateOnClock(if (e.visible) 1f else 0f, if (e.small) Durations.press else Durations.pane, initial = 0f)
                LaunchedEffect(p, e.visible) { if (!e.visible && p == 0f) host.entries.remove(e) }
                CompositionLocalProvider(LocalEntry provides e) { e.content(p) }
            }
        }
    }
}

/** Puts [content] in the pop-up layer while [visible]; it gets the opening progress 0..1, eased. */
@Composable
internal fun Overlay(visible: Boolean, modal: Boolean = true, small: Boolean = false, content: @Composable (progress: Float) -> Unit) {
    val host = LocalOverlay.current ?: error("Pop-ups need AtlasRoot above them")
    val entry = remember { OverlayEntry(host.nextId()) }
    val latest by rememberUpdatedState(content)
    entry.content = { p -> latest(p) }
    entry.modal = modal
    entry.small = small
    LaunchedEffect(visible) {
        entry.visible = visible
        if (visible && entry !in host.entries) host.entries.add(entry)
    }
    DisposableEffect(Unit) { onDispose { host.entries.remove(entry) } }
}

/** Closes on Escape (and the platform's Back) while open. */
@Composable
internal fun Modifier.closeKeys(enabled: Boolean, onDismiss: () -> Unit): Modifier {
    val back = Atlas.platform.back
    val latest by rememberUpdatedState(onDismiss)
    DisposableEffect(enabled, back) {
        val h = if (enabled) back.register { latest() } else null
        onDispose { h?.close() }
    }
    return onPreviewKeyEvent {
        if (enabled && it.type == KeyEventType.KeyDown && (it.key == Key.Escape || it.key == Key.Back)) {
            latest(); true
        } else false
    }
}

/**
 * The behaviour of whatever lies over the app; the looks are the caller's. A screen reader meets one thing with a name,
 * its [title], and with [question] one that wants an answer. The cursor is in it, at [first] if there is one, unless
 * something lies over it in turn. Back and Escape put it away if it is [dismissible]. With [walked] the arrows up and
 * down lead through what it holds.
 */
@Composable
internal fun Modifier.pane(title: String?, onDismiss: () -> Unit, dismissible: Boolean = true, question: Boolean = false, first: FocusRequester? = null, walked: Boolean = false): Modifier {
    val own = remember { FocusRequester() }
    return closeKeys(dismissible, onDismiss)
        .then(if (walked) Modifier.arrowsWalk() else Modifier)
        .semantics {
            if (question) dialog() else popup()
            if (title != null) paneTitle = title
            isTraversalGroup = true
            if (dismissible) dismiss { onDismiss(); true }
        }
        .holdsFocus(own, first).focusRequester(own).focusGroup().focusable()
}

/** All that lies round a pane: it takes every press, so none reaches the app, and closes the pane where it is [dismissible]. */
@Composable
private fun Around(dismissible: Boolean, onDismiss: () -> Unit, modifier: Modifier = Modifier) =
    Box(modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null) { if (dismissible) onDismiss() }.clearAndSetSemantics { })

/**
 * A pane with the app dimmed behind it: from below for a finger, in the middle of a window, where nothing comes from below.
 * One that can be [swiped] away has a grip at its top and follows the finger down.
 */
@Composable
private fun DimmedPane(
    progress: Float,
    title: String?,
    dismissible: Boolean,
    onDismiss: () -> Unit,
    outline: Color,
    question: Boolean,
    first: FocusRequester?,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Atlas.colors
    val pointer = Atlas.pointing == Pointing.Pointer
    val swiped = !question && !pointer
    val down = remember { mutableFloatStateOf(0f) }
    BoxWithConstraints(modifier.fillMaxSize(), contentAlignment = if (pointer) Alignment.Center else Alignment.BottomCenter) {
        val tallest = maxHeight * Metrics.paneTall
        Around(dismissible, onDismiss, Modifier.graphicsLayer { alpha = progress }.background(c.scrim))
        SolidBoxes {
            Column(
                Modifier
                    .padding(Metrics.screenEdge)
                    .widthIn(max = Metrics.paneWide).fillMaxWidth().heightIn(max = tallest)
                    .graphicsLayer {
                        alpha = progress
                        translationY = down.floatValue + if (pointer) 0f else (1f - AtlasEasing.transform(progress)) * Metrics.paneRises.toPx()
                    }
                    .background(c.page).border(1.dp, outline)
                    .pane(title, onDismiss, dismissible, question, first, walked = pointer && !question)
                    .then(if (swiped && dismissible) Modifier.letGoDown(down, onDismiss) else Modifier)
                    .padding(horizontal = 16.dp, vertical = if (swiped) 8.dp else 16.dp),
                verticalArrangement = Arrangement.spacedBy(Metrics.rowGap),
            ) {
                if (swiped) Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 4.dp).size(Metrics.gripWide, Metrics.gripTall).background(c.outline.copy(alpha = 1f)).clearAndSetSemantics { })
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = content)
            }
        }
    }
}

/** Where a page of the app stands, for a [FullPane] that covers just that page. */
class PaneBounds { internal var at by mutableStateOf<Rect?>(null) }

/** Keeps [bounds] at where this stands. */
@Composable
fun Modifier.boundsFor(bounds: PaneBounds): Modifier {
    val host = LocalOverlay.current
    return onGloballyPositioned { bounds.at = host?.placeOf(it) }
}

/**
 * A page over a whole other one ([over]), always of its size: [head] stays at the top, [foot] at the bottom, and [content] has all the room between
 * and scrolls by itself, from its top again for every [part]. It comes up from below; Back, Escape and its own keys close it, and under a finger pulling it down
 * by its head or from the top of what it holds. Where head and foot leave no room between them (a phone on its side with the keyboard up, the
 * largest letters) all three scroll as one, so that nothing is out of reach. No grip and no outline, and nothing is dimmed.
 */
@Composable
fun FullPane(visible: Boolean, onDismiss: () -> Unit, over: PaneBounds, title: String, part: Any? = null, head: @Composable ColumnScope.() -> Unit,
             foot: (@Composable ColumnScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) = Overlay(visible) { p ->
    val c = Atlas.colors
    val pulled = Atlas.pointing != Pointing.Pointer
    val down = remember { mutableFloatStateOf(0f) }
    val at = over.at
    // Beside another page that one is seen, and a press on it closes this.
    Around(true, onDismiss)
    Layout({
        SolidBoxes {
            val scroll = key(part) { rememberScrollState() }
            val all = rememberScrollState()
            var low by remember { mutableStateOf(false) }
            val atTop = { scroll.value == 0 && all.value == 0 }
            Layout({
                Column(Modifier.fillMaxWidth().then(if (pulled && !low) Modifier.letGoDown(down, onDismiss) else Modifier), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = head)
                key(part) {
                    Column(
                        Modifier.fillMaxWidth().scrollbar(scroll).verticalScroll(scroll).padding(horizontal = Metrics.screenEdge, vertical = Metrics.rowGap),
                        verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = content,
                    )
                }
                Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge).padding(bottom = if (foot != null) Metrics.rowGap else 0.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) { foot?.invoke(this) }
            }, Modifier.graphicsLayer { alpha = p; translationY = down.floatValue + (1f - AtlasEasing.transform(p)) * Metrics.paneRises.toPx() }
                .background(c.page).pane(title, onDismiss).then(if (pulled) Modifier.pulledFromTop(down, atTop, onDismiss) else Modifier)
                .heightOfView().scrollbar(all).verticalScroll(all)) { ms, cons ->
                val view = cons.minHeight
                val loose = cons.copy(minHeight = 0)
                val top = ms[0].measure(loose); val end = ms[2].measure(loose)
                val room = view - top.height - end.height
                low = room < Metrics.paneRoomLeast.roundToPx()
                val rest = ms[1].measure(if (low) loose.copy(maxHeight = MostScrolled) else loose.copy(minHeight = room, maxHeight = room))
                val h = maxOf(view, top.height + rest.height + end.height)
                layout(cons.maxWidth, h) { top.place(0, 0); rest.place(0, top.height); end.place(0, h - end.height) }
            }
        }
    }, Modifier.fillMaxSize()) { ms, cons ->
        val r = at ?: Rect(0f, 0f, cons.maxWidth.toFloat(), cons.maxHeight.toFloat())
        val page = ms[0].measure(Constraints.fixed(r.width.toInt(), r.height.toInt()))
        layout(cons.maxWidth, cons.maxHeight) { page.place(r.left.toInt(), r.top.toInt()) }
    }
}

/** As high as a scroller may measure what it holds, in px; more than any page is. */
private const val MostScrolled = 200_000

/** Tells what is scrolled in it, by its least height, how high the view is. */
private fun Modifier.heightOfView(): Modifier = layout { m, cons -> m.measure(cons.copy(minHeight = cons.maxHeight)).let { layout(it.width, it.height) { it.place(0, 0) } } }

/** What is scrolled, pulled on down from its top, pulls the pane ([down]) along. Only a pull that began at the top does, so that scrolling back up never closes it. */
@Composable
private fun Modifier.pulledFromTop(down: MutableFloatState, atTop: () -> Boolean, onLetGo: () -> Unit): Modifier {
    val density = LocalDensity.current
    val latest by rememberUpdatedState(onLetGo)
    val top by rememberUpdatedState(atTop)
    return nestedScroll(remember(down, density) {
        object : NestedScrollConnection {
            private var fromTop: Boolean? = null
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput) return Offset.Zero
                if (fromTop == null) fromTop = top()
                if (down.floatValue <= 0f || available.y >= 0f) return Offset.Zero
                val back = available.y.coerceAtLeast(-down.floatValue); down.floatValue += back
                return Offset(0f, back)
            }
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source != NestedScrollSource.UserInput || fromTop != true || available.y <= 0f) return Offset.Zero
                down.floatValue += available.y; return Offset(0f, available.y)
            }
            override suspend fun onPreFling(available: Velocity): Velocity {
                fromTop = null
                if (down.floatValue <= 0f) return Velocity.Zero
                if (density.letsGo(down.floatValue, available.y)) latest()
                down.floatValue = 0f
                return available
            }
        }
    })
}

/** Far enough [down], or flung at [speed]. */
private fun Density.letsGo(down: Float, speed: Float) = down > Metrics.sheetLetGo.toPx() || speed > Metrics.sheetFlung.toPx()

/** Dragged down ([down] so far, never up) far enough, or flung, it is let go; short of that it comes back. */
@Composable
private fun Modifier.letGoDown(down: MutableFloatState, onLetGo: () -> Unit): Modifier {
    val density = LocalDensity.current
    return draggable(rememberDraggableState { down.floatValue = (down.floatValue + it).coerceAtLeast(0f) }, Orientation.Vertical, onDragStopped = { speed ->
        if (density.letsGo(down.floatValue, speed)) onLetGo()
        down.floatValue = 0f
    })
}

/**
 * Something to choose from, over the app. Under a finger: a sheet from the bottom, square, solid, outlined, the app dimmed
 * behind; swiped down, Back or a tap outside close it. Under a pointer: a small box under the piece that was pressed (or
 * at the mouse), never out of the window, walked with the arrows; a [wide] one (a form) stands in the middle. Escape or a
 * press outside close either, unless [dismissible] is false. [title] is the pane's name for a screen reader.
 */
@Composable
fun Sheet(
    visible: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
    dismissible: Boolean = true,
    initialFocus: FocusRequester? = null,
    wide: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val outline = Atlas.colors.outlineStrong
    // Where it was opened from is taken as it opens, and kept while it closes.
    val host = LocalOverlay.current
    val density = LocalDensity.current
    val boxed = Atlas.pointing == Pointing.Pointer && !wide
    val from = remember { arrayOfNulls<Rect>(1) }
    remember(visible) { if (visible) from[0] = host?.anchorNow(with(density) { Metrics.openerTall.toPx() }) }
    Overlay(visible, small = boxed && from[0] != null) { p ->
        val at = from[0]
        if (boxed && at != null) Box(modifier.fillMaxSize()) {
            Around(dismissible, onDismiss)
            SmallBox(p, at, title, dismissible, onDismiss, outline, initialFocus, content)
        } else DimmedPane(p, title, dismissible, onDismiss, outline.copy(alpha = 0.6f), question = false, initialFocus, modifier, content)
    }
}

/**
 * The room for a box opened from [from] in a window [wide] by [tall], [edge] of which stays free all round. A box stands under
 * its piece, or over it where there is more room and too little below. From a point, or where neither side has [least], it
 * goes over the piece instead, moved up as far as it must.
 */
internal class BoxRoom(private val from: Rect, private val wide: Int, private val tall: Int, private val edge: Int, private val least: Int) {
    private val below = tall - edge - from.bottom.toInt()
    private val above = from.top.toInt() - edge
    private val beside = maxOf(below, above)

    /** The most a box gets: what is over is scrolled to inside it. */
    val widest = (wide - 2 * edge).coerceAtLeast(0)
    val tallest = (tall - 2 * edge).coerceAtLeast(0).let { if (from.height == 0f || beside < least) it else minOf(it, beside) }

    /** Where a box [w] by [h], neither over its most, has its corner. */
    fun corner(w: Int, h: Int): IntOffset {
        fun inside(at: Int, size: Int, room: Int) = at.coerceAtMost(room - edge - size).coerceAtLeast(minOf(edge, room - size)).coerceAtLeast(0)
        val y = when {
            from.height == 0f || h > beside -> from.bottom.toInt()
            h > below -> from.top.toInt() - h
            else -> from.bottom.toInt()
        }
        return IntOffset(inside(from.left.toInt(), w, wide), inside(y, h, tall))
    }
}

/** Lays its one child out as a box opened from [from] ([BoxRoom]). */
@Composable
internal fun BoxFrom(from: Rect, content: @Composable () -> Unit) {
    Layout(content, Modifier.fillMaxSize()) { ms, cons ->
        val room = BoxRoom(from, cons.maxWidth, cons.maxHeight, Metrics.boxEdge.roundToPx(), Metrics.boxLeast.roundToPx())
        val box = ms[0].measure(Constraints(maxWidth = room.widest, maxHeight = room.tallest))
        layout(cons.maxWidth, cons.maxHeight) { box.place(room.corner(box.width, box.height)) }
    }
}

/** Up and Down go from one thing to the next (a text field keeps its own), Home and End to the first and the last. */
@Composable
internal fun Modifier.arrowsWalk(): Modifier {
    val focus = LocalFocusManager.current
    // To the end by steps, since the cursor can only be sent to a neighbour. Each goes strictly up or down and so there is a
    // last; the count is far over the rows any pane has, and keeps a fault in the search for a neighbour from holding the app.
    fun toEnd(way: FocusDirection): Boolean { for (i in 0 until 200) if (!focus.moveFocus(way)) break; return true }
    return onKeyEvent {
        if (it.type != KeyEventType.KeyDown) false
        else when (it.key) {
            Key.DirectionDown -> focus.moveFocus(FocusDirection.Next)
            Key.DirectionUp -> focus.moveFocus(FocusDirection.Previous)
            Key.MoveHome -> toEnd(FocusDirection.Up)
            Key.MoveEnd -> toEnd(FocusDirection.Down)
            else -> false
        }
    }
}

/** A [Sheet] under a pointer: the small box under what opened it. */
@Composable
private fun SmallBox(progress: Float, from: Rect, title: String?, dismissible: Boolean, onDismiss: () -> Unit, outline: Color, first: FocusRequester?, content: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    BoxFrom(from) {
        SolidBoxes {
            Column(
                Modifier.width(Metrics.boxWide).graphicsLayer { alpha = progress }.background(Atlas.colors.page).border(1.dp, outline)
                    .pane(title, onDismiss, dismissible, first = first, walked = true)
                    .scrollbar(scroll).verticalScroll(scroll).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = content,
            )
        }
    }
}

/** A dialog: like a sheet but it asks; outlined in [outline] (red for a dangerous question). */
@Composable
fun Dialog(
    visible: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
    dismissible: Boolean = true,
    outline: Color? = null,
    initialFocus: FocusRequester? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Atlas.colors
    Question(visible, onDismiss, modifier, title, dismissible, if (outline != null) c.accentLine(outline).copy(alpha = 0.8f) else c.outlineStrong.copy(alpha = 0.6f), initialFocus) { content() }
}

/** What [Dialog] and [Confirm] are made of. [content] is told whether the question stands: one still opening may have come under a finger that was pressing something else. */
@Composable
private fun Question(visible: Boolean, onDismiss: () -> Unit, modifier: Modifier, title: String?, dismissible: Boolean, outline: Color, first: FocusRequester?, content: @Composable ColumnScope.(stands: Boolean) -> Unit) =
    Overlay(visible) { p -> DimmedPane(p, title, dismissible, onDismiss, outline, question = true, first, modifier) { content(p >= 1f) } }

/**
 * A confirmation. The dangerous answer is outlined (never solid), on the end side, and ignores presses until
 * the question has fully opened; focus, Enter, Escape, Back and a tap outside all land on [cancel].
 */
@Composable
fun Confirm(
    visible: Boolean,
    title: String,
    confirm: String,
    cancel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    body: String? = null,
    dangerous: Boolean = true,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val no = remember { FocusRequester() }
    Question(visible, onDismiss, Modifier, title, true, if (dangerous) c.accentLine(c.stop).copy(alpha = 0.8f) else c.outlineStrong, no) { stands ->
        Text(title, style = t.title, color = c.words, heading = true)
        if (body != null) Text(body, style = t.body, color = c.second)
        Spacer(Modifier.size(8.dp))
        AnswerRow(no = { Button(cancel, onDismiss, Modifier.focusRequester(no), answer = true) },
            yes = { Button(confirm, { if (stands) onConfirm() }, kind = if (dangerous) ButtonKind.Danger else ButtonKind.Main, answer = true) })
    }
}

/**
 * A toast: a short message over the app that leaves by itself after [durationMs] (or on [onDismiss]'s
 * action), heard politely by a screen reader. Not modal. With [durationMs] null it has no timer of its own: the
 * caller (usually a mind that already times its notes) takes it away.
 */
@Composable
fun Toast(
    message: String,
    visible: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    action: String? = null,
    onAction: (() -> Unit)? = null,
    durationMs: Long? = if (action == null) Metrics.noteStays else Metrics.actionStays,
    bottomOffset: Dp = 72.dp,
) {
    val latest by rememberUpdatedState(onDismiss)
    LaunchedEffect(visible, durationMs) { if (visible && durationMs != null) { delay(durationMs); latest() } }
    Overlay(visible, modal = false, small = true) { p ->
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            SolidBoxes {
                NoteBar(
                    message, action, { onAction?.invoke() },
                    modifier.padding(start = Metrics.screenEdge, end = Metrics.screenEdge, bottom = bottomOffset)
                        .graphicsLayer { alpha = p; translationY = (1f - AtlasEasing.transform(p)) * Metrics.paneRises.toPx() / 2 },
                )
            }
        }
    }
}

/**
 * The bar a passing note is drawn in, where the caller puts it (the bottom of a screen, over it, never taking
 * focus): its words, and one quiet action. Heard politely, once. [Toast] puts it in the pop-up layer with a timer.
 */
@Composable
fun NoteBar(words: String, action: String?, onAction: () -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    Row(
        modifier.widthIn(max = Metrics.paneWide).fillMaxWidth()
            .background(c.boxSeen.mix(c.words, 0.06f).copy(alpha = 1f)).border(1.dp, c.outlineStrong)
            .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(words, Modifier.weight(1f).padding(vertical = 10.dp), style = t.body, color = c.words)
        if (action != null) Button(action, onAction, Modifier.padding(start = 8.dp), kind = ButtonKind.Quiet)
    }
}
