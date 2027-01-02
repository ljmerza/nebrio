package nebrio.window

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.home.HomeApp
import nebrio.model.device.KeysTo
import nebrio.model.device.LastScreen
import nebrio.model.device.PaneContent
import nebrio.model.device.SessionAt
import nebrio.model.device.TrayPrefs
import nebrio.model.device.WindowLayout
import nebrio.talk.LocalFileRef
import nebrio.talk.Offer
import nebrio.talk.Talk

/** [showsList], [showsSession], [showsPane]: which of the three stand side by side now; narrow, only one. Widths are what each gets. */
@Immutable data class WindowPicture(val layout: WindowLayout, val narrow: Boolean, val showsList: Boolean, val showsSession: Boolean, val showsPane: Boolean, val listWidth: Int, val sessionWidth: Int, val paneWidth: Int, val pane: PaneContent?, val paneTitle: String?, val closePane: String, val back: Boolean, val textSize: Int, val panes: List<PaneOffer>, /** Said once where there is no tray. */ val noTray: String?)
@Immutable data class PaneOffer(val pane: PaneContent, val label: String, val open: Boolean, val offer: Offer)

/** Where a small box goes: under what opened it or at the mouse, moved to stay within the window; one larger than the window is cut to it. */
@Immutable data class MenuAt(val x: Int, val y: Int, val width: Int, val height: Int)
object MenuPlace {
    /** What stays free between a menu and the window's edge, so that its shadow and rounded corner are seen whole. */
    const val Edge = 8
    /** Less room than one line under the finger: the menu goes to the mouse's place instead of being cut to nothing. */
    const val OneLine = 48
    private fun fit(at: Int, size: Int, room: Int): Pair<Int, Int> { val s = minOf(size, maxOf(0, room - 2 * Edge)); return at.coerceIn(minOf(Edge, room), maxOf(minOf(Edge, room), room - Edge - s)) to s }
    fun atMouse(x: Int, y: Int, width: Int, height: Int, window: WindowLayout): MenuAt { val (ax, w) = fit(x, width, window.width); val (ay, h) = fit(y, height, window.height); return MenuAt(ax, ay, w, h) }
    /** Under the button; above it where there is more room there and too little below. */
    fun under(left: Int, top: Int, bottom: Int, width: Int, height: Int, window: WindowLayout): MenuAt {
        val below = window.height - Edge - bottom; val above = top - Edge
        val y = if (height > below && above > below) maxOf(Edge, top - height) else bottom
        val room = if (y < top) top - Edge else below
        val (ax, w) = fit(left, width, window.width)
        return if (room < OneLine) atMouse(left, y, width, height, window) else MenuAt(ax, y, w, minOf(height, room))
    }
}
/** The keyboard's walk through a menu: what can't be chosen is passed over; first and last, and round. */
@Immutable data class MenuWalk(val can: List<Boolean>, val at: Int = -1) {
    private fun step(by: Int): MenuWalk { if (can.none { it }) return this; var i = if (at < 0 && by < 0) 0 else at; do { i = Math.floorMod(i + by, can.size) } while (!can[i]); return copy(at = i) }
    fun down() = step(1)
    fun up() = step(-1)
    fun first() = copy(at = -1).down()
    fun last() = copy(at = 0).up()
    /** What Enter presses; null: nothing chosen yet. */
    val enter: Int? get() = at.takeIf { it in can.indices && can[it] }
}

/** The drawn terminal's text, in units, and its paste question. */
object TerminalText {
    /** As the app's own code is drawn, until the person zooms. */
    const val First = 13
    /** Smaller can't be read, larger leaves no room for a program's eighty columns even on a wide screen. */
    const val Smallest = 8
    const val Largest = 32
    /** One line is what the person meant to type; from two on a program may run each by itself, so the app asks. */
    const val PasteAsksFrom = 2
}

enum class EscapeDoes { ToTerminal, OneStepBack, Nothing }
enum class Dropped { OnSession, OnNewSession, Elsewhere }

/** The desktop's window: the three parts, their widths, the way back, the tray's one word, drops and links from outside. */
class WindowMind internal constructor(private val home: HomeApp, private val talk: Talk, parent: CoroutineScope) {
    private data class S(val layout: WindowLayout, val noTray: Boolean = false, val paneOf: SessionAt? = null)
    private val lock = Any()
    private val st = MutableStateFlow(S(home.store.value.window ?: First, paneOf = home.store.value.paneOf))
    private val flow = MutableStateFlow(draw())
    val picture: StateFlow<WindowPicture> get() = flow

    init {
        // In a narrow window a pane lies over the session. Whoever opens a session wants its text, not the pane somebody looked into
        // before; only a conversation that became another one under its open pane keeps that.
        home.nav.opening = { from, to ->
            val became = from is LastScreen.Screen.Session && to is LastScreen.Screen.Session && from != to && from.server == to.server && talk.session(from.server, from.sessionId).sessionId.value == to.sessionId
            if (st.value.layout.let { it.narrow && it.pane != null } && !became) closePane()
        }
        parent.launch(start = CoroutineStart.UNDISPATCHED) {
            var was = session()
            // Every move, not the page alone: the window is redrawn for other reasons too, and one that fell on a short stop at Home would stay.
            home.nav.moves.collect {
                val now = session()
                // The pane is for the session beside it: what names something of the session before goes with it.
                if (now != was) { was = now; set { l -> when (l.pane) { is PaneContent.Helper -> if (now == null || now.here() == st.value.paneOf) l else l.copy(pane = null); is PaneContent.Files -> l.copy(pane = PaneContent.Files(null)); else -> l } } } else redraw()
            }
        }
        parent.launch(start = CoroutineStart.UNDISPATCHED) { home.store.state.collect { redraw() } }
        parent.launch(start = CoroutineStart.UNDISPATCHED) { home.connections.views.collect { redraw() } }
    }

    private fun LastScreen.Screen.Session.here() = SessionAt(server, sessionId)
    private fun session() = home.nav.now.value as? LastScreen.Screen.Session
    private fun redraw() { synchronized(lock) { flow.value = draw() }; holdPane() }
    private fun set(keep: Boolean = true, f: (WindowLayout) -> WindowLayout) {
        val l = synchronized(lock) { st.update { it.copy(layout = f(it.layout)) }; flow.value = draw(); st.value.layout }
        holdPane()
        if (keep) {
            val of = st.value.paneOf.takeIf { l.pane is PaneContent.Helper }
            home.store.update { s -> if (s.window == l && s.paneOf == of) s else s.copy(window = l, paneOf = of) }
        }
    }

    private fun draw(): WindowPicture {
        val s = st.value; val l = s.layout; val at = home.nav.now.value; val beside = session()
        val elsewhere = at != LastScreen.Screen.Home && beside == null
        val pane = l.pane?.takeIf { beside != null && offer(it).can }
        // The session keeps a readable width: the pane gives way first, then the list.
        val list = l.listWidth.coerceIn(ListMin, maxOf(ListMin, minOf(ListMax, l.width - SessionMin)))
        val room = l.width - list - SessionMin
        val wide = !l.narrow; val paneW = if (pane == null) 0 else l.paneWidth.coerceIn(WindowLayout.PaneMin, WindowLayout.PaneMax).coerceAtMost(maxOf(WindowLayout.PaneMin, room))
        val showsPane = pane != null
        val showsSession = if (wide) true else (beside != null || elsewhere) && !showsPane
        val showsList = if (wide) !(showsPane && l.width - list - paneW < SessionMin) else !showsSession && !showsPane
        val lw = if (!showsList) 0 else if (wide) list else l.width; val pw = if (!showsPane) 0 else if (wide) paneW else l.width
        return WindowPicture(l, l.narrow, showsList, showsSession, showsPane, lw, if (showsSession) l.width - lw - pw else 0, pw, pane, pane?.let(WordsWindow::pane), WordsWindow.closePane, showsPane || at != LastScreen.Screen.Home, home.store.value.terminal.textSize,
            if (beside == null) emptyList() else listOf(PaneContent.Changes, PaneContent.IsolatedWork, PaneContent.Files(null), PaneContent.Terminal).map { PaneOffer(it, WordsWindow.pane(it), pane != null && pane::class == it::class, offer(it)) }, if (s.noTray) WordsWindow.noTray else null)
    }
    /** Can't and no why: not offered here at all. */
    private fun offer(p: PaneContent): Offer {
        val at = session() ?: return Offer(false, null); val v = home.connections.view(at.server)?.value ?: return Offer(false, null)
        val f = v.picture?.facts?.features.orEmpty(); val s = v.picture?.sessions?.get(at.sessionId)
        val ok = when (p) { PaneContent.Board -> false /* everyone at work stands in the session's details */; PaneContent.IsolatedWork -> s?.sealed?.copy != null; PaneContent.Terminal -> nebrio.model.connection.Feature.Terminal in f; is PaneContent.Helper -> at.here() == st.value.paneOf; else -> true }
        return if (ok) Offer.Yes else Offer(false, null)
    }

    // ---- its size and parts

    /** The window's size, in units. Kept when the person lets go ([setFree]) or the app closes. */
    fun resized(width: Int, height: Int) { if (width > 0 && height > 0) set(false) { it.copy(width = width, height = height) } }
    fun dragList(width: Int) = set(false) { it.copy(listWidth = width.coerceIn(ListMin, ListMax)) }
    fun dragPane(width: Int) = set(false) { it.copy(paneWidth = width.coerceIn(WindowLayout.PaneMin, WindowLayout.PaneMax)) }
    fun setFree() = set { it }
    fun openPane(p: PaneContent) {
        // A helper stands beside the session it was opened from, and beside no other.
        if (p is PaneContent.Helper) synchronized(lock) { st.update { it.copy(paneOf = session()?.here()) } }
        if (offer(p).can) set { it.copy(pane = p) }
    }
    fun closePane() = set { it.copy(pane = null) }
    /** One step: what lies over the window, the pane, the session, then whatever the app's own way back does. False: there is nothing to go back from. */
    fun back(): Boolean = home.nav.back()
    private var paneHeld: AutoCloseable? = null
    private fun holdPane() = synchronized(lock) {
        val shown = flow.value.showsPane
        if (shown && paneHeld == null) paneHeld = home.nav.holdBack { val now = draw().showsPane; if (now) closePane(); now }  // as it is now: a page opened a moment ago lies over the pane already
        else if (!shown) { paneHeld?.close(); paneHeld = null }
    }
    /** Escape goes to the program in the terminal while the keys do; otherwise one step back. */
    fun escape(): EscapeDoes {
        val t = session()?.let { talk.session(it.server, it.sessionId).terminal }
        if (picture.value.pane == PaneContent.Terminal && t?.keysTo?.value == KeysTo.Terminal) { t.key(nebrio.talk.TerminalPage.Keys.Escape); return EscapeDoes.ToTerminal }
        if (!picture.value.back && !home.nav.held) return EscapeDoes.Nothing
        return if (back()) EscapeDoes.OneStepBack else EscapeDoes.Nothing
    }
    fun textSize(n: Int) { home.store.update { it.copy(terminal = it.terminal.copy(textSize = n.coerceIn(TerminalText.Smallest, TerminalText.Largest))) } }

    // ---- the tray

    /** The platform found out whether this computer has a tray. Without one that is said once, ever ([WindowPicture.noTray]). */
    fun tray(there: Boolean) {
        if (there || home.store.value.tray.saidOnceWithout) return
        home.store.update { it.copy(tray = TrayPrefs(true)) }
        synchronized(lock) { st.update { it.copy(noTray = true) }; flow.value = draw() }
    }
    fun noTrayRead() = synchronized(lock) { st.update { it.copy(noTray = false) }; flow.value = draw() }

    // ---- what comes from outside

    /** Files dropped with the mouse: attached as if chosen, never sent. */
    fun dropped(on: Dropped, files: List<LocalFileRef>) {
        when (on) {
            Dropped.OnSession -> { val at = session(); if (at == null) home.notes.say(WordsWindow.dropCannot) else talk.session(at.server, at.sessionId).box.let { b -> files.forEach(b::attach) } }
            Dropped.OnNewSession -> if (talk.sheet.picture.value == null) home.notes.say(WordsWindow.dropCannot) else files.forEach(talk.sheet::attach)
            Dropped.Elsewhere -> home.notes.say(WordsWindow.dropCannot)
        }
    }

    /**
     * What a second start of the program handed to this one over its socket (TS-30): one pairing link of at most [LinkMost] bytes and nothing
     * else. It goes through the question for links from outside; everything else is dropped without a word of it kept. True: the question is shown.
     */
    fun openedLink(bytes: ByteArray): Boolean {
        val link = OpenedLinks.one(bytes) ?: return false
        home.arrivals.link(link); return true
    }

    companion object {
        /** The window as it opens the first time: list, session and pane fit side by side, on a small laptop's screen too. */
        val First = WindowLayout(width = 1280, height = 800, listWidth = 360, paneWidth = 440, pane = null)
        /** The list: under this a card's name and state no longer fit on their lines; over it only empty room is added. */
        private const val ListMin = 220
        /** Twice the first width. */
        private const val ListMax = 640
        /** The session keeps the width of a phone, for which its page is laid out: the pane, then the list give way before it does. */
        private const val SessionMin = 360
    }
}

/** Both ends of the hand over between two starts of the program. */
object OpenedLinks {
    const val LinkMost = nebrio.model.common.Limits.PASTED_LINK
    /** The one link in what came; null: something else. */
    fun one(bytes: ByteArray): String? {
        if (bytes.size > LinkMost) return null
        val text = try { Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString() } catch (_: java.nio.charset.CharacterCodingException) { return null }
        val s = text.removeSuffix("\n")
        if (s.isEmpty() || s.any { it.isWhitespace() || it.isISOControl() }) return null
        return s.takeIf { nebrio.connection.PairingLinks.holdsLink(it) }
    }
    /** What the program was started with: the bytes to hand to the running one, or null when it wasn't started for a link. */
    fun of(arguments: List<String>): ByteArray? = arguments.singleOrNull()?.toByteArray()?.takeIf { one(it) != null }
}
