package nebrio.screens


import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasChoices
import atlas.AtlasPlate
import atlas.AtlasRoot
import atlas.FontChoice
import atlas.PaneDivider
import atlas.Text
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import nebrio.app.App
import nebrio.home.WordsHomeFrame
import nebrio.manage.DesktopKey
import nebrio.manage.WordsFont
import nebrio.model.common.ServerKey
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.screens.home.ArrivalLayer
import nebrio.screens.home.BannerLayer
import nebrio.screens.home.CardChoices
import nebrio.screens.home.ConnectionLogPage
import nebrio.screens.home.HomeIn
import nebrio.screens.home.HomeUi
import nebrio.screens.home.HomeWays
import nebrio.screens.home.LocalHomeWays
import nebrio.screens.home.NoteLayer
import nebrio.screens.home.ServerPageScreen
import nebrio.screens.home.ServersAsking
import nebrio.screens.home.ShareLayer
import nebrio.screens.home.WaitingPage
import nebrio.screens.home.WelcomeScreen
import nebrio.screens.home.welcomeShowing
import nebrio.screens.manage.FilePage
import nebrio.screens.manage.ManageNav
import nebrio.screens.manage.Place
import nebrio.screens.parts.LocalFootTaken
import nebrio.screens.parts.LocalHoldBack
import nebrio.screens.parts.LocalKeptHidden
import nebrio.screens.parts.OwnerAsked
import nebrio.screens.talk.PaneState

/** How far the banner keeps below the top: a top bar's height, so it never covers Back or Home's keys. */
private val barHeight: Dp @Composable get() = Atlas.target + 8.dp

/**
 * What is open on the session shown now, held outside the panes: a window dragged from one room to the other draws the
 * session in another place, and the terminal, a half-typed side question and what was unfolded go along. Gone with the session.
 */
private class OpenPane {
    private var of: LastScreen.Screen.Session? = null
    private var ui = PaneState()
    fun of(s: LastScreen.Screen.Session): PaneState { if (of != s) { of = s; ui = PaneState() }; return ui }
    fun left() { of = null }
}

/**
 * What a window or a phone shows, all of it. At the bottom lies the chart. On it stands the place
 * [nebrio.home.Whereabouts] names: alone, or with the list to its left and the session's details to its right, which is
 * for [Panes] to say. Before the first computer is paired, and during a pairing, the welcome stands there.
 *
 * Over every place there may be one of these, and each is drawn here and nowhere else: the banner, a passing note,
 * what a card offers, a server's question, an arrival that waits, sharing, starting a session, going on with another
 * provider. Keys: [nebrio.screens.parts.Shortcuts].
 *
 * To be put right inside [nebrio.screens.parts.ScreensTheme]. Pop-ups need nothing more; their layer is in here.
 */
@Composable
fun WholeApp(app: App, where: Surroundings, panes: Panes = remember(app) { Panes() }) {
    // The person's own choices, over everything at once: the font of words, the size of text, and on a desktop the size
    // of everything.
    val personal by app.personal.collectAsState()
    AtlasChoices(fontOf(personal.font), personal.textScale, personal.scale) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // Read so that a pane opened or a line dragged draws anew; what is drawn is always the core's newest word.
            app.window.picture.collectAsState().value
            val screen by app.screen.collectAsState()
            val narrow = maxWidth.value / Panes.unitOf(LocalDensity.current.fontScale) < nebrio.model.device.WindowLayout.NarrowUnder
            // One at a time, a session is arrived at on its chat, whatever stood beside the one before it.
            remember(screen as? LastScreen.Screen.Session) { if (where.room == Room.One || narrow) app.window.closePane() }
            val stand = panes.stand(app.window, where.room, maxWidth, maxHeight, LocalDensity.current.fontScale)
            WholeAppIn(app, remember(where, stand.room) { if (stand.room == where.room) where else RoomIn(where, stand.room) }, panes, stand)
        }
    }
    // The widths the person dragged, kept by the core; a drag is handed to it once the line rests.
    LaunchedEffect(personal.detailsWidth) { panes.kept(personal.detailsWidth) }
    LaunchedEffect(panes) {
        snapshotFlow { panes.detailsDragged }.collectLatest { d ->
            delay(LineRests)
            val di = d?.value?.roundToInt()
            if (di != app.personal.value.detailsWidth) app.paneWidths(null, di)
        }
    }
}

/** How long a dragged line has to stand still before its place is kept: the file is written once for a drag, not for each step of it. */
private const val LineRests = 400L

/** The same place with other room: a window made narrow, or a pane that shows one page at a time (see [Panes]). */
internal class RoomIn(where: Surroundings, override val room: Room) : Surroundings by where

/** The person's font of words as the look names it. */
internal fun fontOf(f: WordsFont): FontChoice = when (f) { WordsFont.Jakarta -> FontChoice.Jakarta; WordsFont.Atkinson -> FontChoice.Atkinson; WordsFont.Noto -> FontChoice.Noto }

@Composable
private fun WholeAppIn(app: App, where: Surroundings, panes: Panes, stand: Panes.Stand) {
    val h = rememberHomeIn(app, where)
    val ui = h.ui
    val open = remember(app) { OpenPane() }
    val focus = remember { FocusRequester() }
    // Keys reach the app from wherever focus is inside it (the sheets too: the pop-up layer is inside this box). When
    // focus has left everything (a sheet closed and took it along, a screen went away), the app takes it back, so the
    // keyboard never goes dead.
    var holds by remember { mutableStateOf(false) }
    LaunchedEffect(holds) { if (!holds) runCatching { focus.requestFocus() } }
    // A page opened from over every screen (adding a provider to move sessions to): drawn over the screen until left.
    var over by remember { mutableStateOf<Place?>(null) }
    val holdBack = remember(app) { { handler: () -> Boolean -> app.home.nav.holdBack(handler) } }
    // What changed in a project's folder, opened from Home: over the screen until left, as the places above.
    var changed by remember { mutableStateOf<Pair<ServerKey, String>?>(null) }
    val ways = remember(app, where.pointing) {
        HomeWays(changes = { k, folder -> changed = k to folder }, isolated = { over = Place.Sealed(it) }, whatsNew = { over = Place.WhatsNew(it, false) }, settings = { over = Place.OnServer(it) },
            hasSettings = { hasSettings(app.connections.view(it)?.value) }, swipes = where.pointing == atlas.Pointing.Touch)
    }
    // Several things on screen may each ask to be kept out of screenshots; the last one to go lets go.
    val hide = remember(where) { var n = 0; { on: Boolean -> n += if (on) 1 else -1; where.hidden(n > 0) } }
    // Another screen chosen (from the list beside it, or by one of these pages itself) takes their place.
    val at by app.screen.collectAsState()
    LaunchedEffect(at) { over = null; changed = null }
    val foot = remember { mutableStateOf(0.dp) }
    CompositionLocalProvider(LocalFootTaken provides foot, LocalHomeIn provides h, LocalHoldBack provides holdBack, LocalHomeWays provides ways, LocalKeptHidden provides hide) {
    // The phone's own bars, its cut-out and the keyboard: the page's colour goes under them, and everything of the app,
    // its sheets and dialogs too (they live in AtlasRoot's layer), keeps inside them.
    Box(Modifier.fillMaxSize().background(Atlas.colors.page).focusRequester(focus).onFocusChanged { holds = it.hasFocus }.focusable()
        .onKeyEvent { shortcut(app, ui, where.room, it) }.semantics { testTag = "whole-app" }) {
    AtlasRoot(Modifier.safeDrawingPadding()) {
        val screen by app.screen.collectAsState()
        if (screen !is LastScreen.Screen.Session) open.left()
        val wp by h.pics.welcome.collectAsState()
        val hp by h.pics.home.collectAsState()
        val sp by h.pics.servers.collectAsState()
        Box(Modifier.fillMaxSize()) {
            Chart(screen)
            val noTray = app.window.picture.collectAsState().value.noTray
            // How tall that note is: the banner over a page keeps below it and below the page's bar.
            var said by remember { mutableStateOf(0) }
            val welcomeUp = welcomeShowing(wp.showing) && !(hp.nothingPaired && screen != LastScreen.Screen.Home)
            Box(Modifier.fillMaxSize().safeDrawingPadding()) {
              Column(Modifier.fillMaxSize()) {
                // A computer without a tray: said once, until it is read.
                noTray?.let { atlas.Note(atlas.NoteKind.Info, it, Modifier.onSizeChanged { said = it.height }.padding(8.dp), onDismiss = app.window::noTrayRead) }
                // An agent's accounts stand alone: no card that tells of a limit reached, and no allowance, beside them (TS-94).
                val list = stand.list?.takeIf { screen !is LastScreen.Screen.AgentAccounts }
                when {
                    // The welcome has no bar for the banner to sit under, so the banner takes its own room above it
                    // rather than covering the welcome's buttons.
                    welcomeUp -> {
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) { BannerLayer(h) }
                        WelcomeScreen(h, where, Modifier.weight(1f))
                    }
                    stand.room == Room.One -> Box(Modifier.weight(1f)) { Detail(app, h, where, screen, null, false, panes, open) }
                    else -> Row(Modifier.weight(1f).fillMaxWidth()) {
                        // The list gives way where the pane and the session leave it no room; it comes back with the pane's closing.
                        if (list != null) {
                            HomePane(app, where, Modifier.width(list).fillMaxHeight())
                            PaneDivider({ panes.dragList(app.window, it, stand.unit) }, WordsHomeFrame.listWidth, onLetGo = app.window::setFree)
                        }
                        // Beside the list the banner has room of its own over what was chosen: it stays until it is put away
                        // or opened, and would lie on the session's own keys and notices that long. The list doesn't move.
                        Column(Modifier.weight(1f).fillMaxHeight()) {
                          if (over == null) BannerLayer(h)
                          Box(Modifier.weight(1f).fillMaxWidth()) {
                            if (screen == LastScreen.Screen.Home) Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                                Text(WordsHomeFrame.nothingChosen, color = Atlas.colors.quiet)
                            } else Detail(app, h, where, screen, stand, true, panes, open)
                          }
                        }
                    }
                }
              }
            }
            over?.let { pl ->
                Box(Modifier.fillMaxSize().background(Atlas.colors.page)) {
                    ManagePane(app, where, screen, Modifier.fillMaxSize(), panes, start = pl, onLeave = { over = null })
                }
            }
            changed?.let { (k, folder) -> Box(Modifier.fillMaxSize().background(Atlas.colors.page).safeDrawingPadding()) { FolderChanges(app, where, k, folder, Modifier.fillMaxSize()) { changed = null } } }
            Box(Modifier.safeDrawingPadding().fillMaxSize(), contentAlignment = Alignment.TopCenter) { if (!welcomeUp && (where.room == Room.One || over != null)) BannerLayer(h, Modifier.padding(top = barHeight + if (noTray != null && over == null) with(LocalDensity.current) { said.toDp() } else 0.dp)) }
            Box(Modifier.safeDrawingPadding().fillMaxSize(), contentAlignment = Alignment.BottomCenter) { NoteLayer(h, Modifier.padding(bottom = foot.value)) }
        }
        if (ui.choicesOpen.value == 0) CardChoices(h)
        ServersAsking(h)
        ArrivalLayer(h)
        ShareLayer(h)
        // From the form to where the agent signs in and back: the form waits, as it was, while the accounts are in front.
        val form = screen !is LastScreen.Screen.AgentAccounts
        if (form) StartingSheet(app, where) { over = Place.Sealed(it) }
        DropLayer(app, where.drops, form && app.talk.sheet.picture.collectAsState().value != null)
        MovingLayer(app) { pl -> app.manage.closeMoving(); over = pl }
        ViewerLayer(app, where) { over = it }
        // Over everything: what asks for it can be on any screen.
        val asked by app.owner.question.collectAsState()
        OwnerAsked(asked, { app.owner.yes() }, { app.owner.no() })
    }
    }
    }
}

/** The chart behind everything; it recedes behind every screen but Home. */
@Composable
private fun Chart(screen: LastScreen.Screen) {
    // As tall as the room has ever been at this width: the keyboard coming up hides its foot rather than redrawing
    // every star in a new place.
    BoxWithConstraints(Modifier.fillMaxSize().clipToBounds()) {
        var tallest by remember(maxWidth) { mutableStateOf(maxHeight) }
        if (maxHeight > tallest) tallest = maxHeight
        AtlasPlate(Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).height(tallest), recede = screen != LastScreen.Screen.Home)
    }
}

/** The screen [screen]: Home, a session, a server's page, the connection log, or one of the pages of a server or the app. */
@Composable
private fun Detail(app: App, h: HomeIn, where: Surroundings, screen: LastScreen.Screen, stand: Panes.Stand?, inFrame: Boolean, panes: Panes, open: OpenPane) {
    val m = Modifier.fillMaxSize()
    when (screen) {
        // The log is a screen of its own (the core's): Back is the navigator's.
        is LastScreen.Screen.ConnectionLog -> h.pics.servers.collectAsState().value.log?.let { ConnectionLogPage(h, it, m) }
        LastScreen.Screen.Home -> if (!inFrame) HomePane(app, where, m)
        is LastScreen.Screen.Session -> key(screen.server.value, screen.sessionId.value) { 
            val details = stand?.takeIf { it.pane == null }?.let { panes.details(it.room, it.session, LocalDensity.current.fontScale) }
            SessionLand(where.drops, m) { SessionPane(app, where, screen.server, screen.sessionId, m, open.of(screen), details?.let { d -> PaneEdge(d) { panes.dragDetails(it, d) } },
                stand?.pane?.let { w -> PaneEdge(w, app.window::setFree) { panes.dragPane(app.window, it, stand.unit) } }) }
        }
        is LastScreen.Screen.ServerPage -> ServerPageScreen(h, screen.server, m)
        is LastScreen.Screen.Waiting -> WaitingPage(h, screen.server, { app.home.nav.back() }, m)
        else -> ManagePane(app, where, screen, m, panes)
    }
}

/** The key as the core's [DesktopKey] names it: the ones it may take (larger, smaller, its own size, a server by number, a side of Home). */
private fun desktopKey(e: KeyEvent): String? = when (e.key) {
    Key.Equals -> if (e.isShiftPressed) "+" else "="
    Key.Plus, Key.NumPadAdd -> "+"
    Key.Minus, Key.NumPadSubtract -> "-"
    else -> Digits.indexOfFirst { e.key in it }.takeIf { it >= 0 }?.toString()
}

/** The digits' keys in their order, over the letters and on the number pad. */
private val Digits = listOf(listOf(Key.Zero, Key.NumPad0), listOf(Key.One, Key.NumPad1), listOf(Key.Two, Key.NumPad2), listOf(Key.Three, Key.NumPad3), listOf(Key.Four, Key.NumPad4),
    listOf(Key.Five, Key.NumPad5), listOf(Key.Six, Key.NumPad6), listOf(Key.Seven, Key.NumPad7), listOf(Key.Eight, Key.NumPad8), listOf(Key.Nine, Key.NumPad9))

private fun shortcut(app: App, ui: HomeUi, room: Room, e: KeyEvent): Boolean {
    if (e.type != KeyEventType.KeyDown) return false
    val ctrl = e.isCtrlPressed || e.isMetaPressed
    // The core's own keys first (a desktop's larger, smaller, its own size, and a server by its number); what it leaves
    // is the app's.
    if (ctrl || e.isAltPressed) desktopKey(e)?.let { k -> if (app.key(DesktopKey(ctrl, k, alt = e.isAltPressed && !ctrl))) return true }
    val home = app.home.home
    // With one pane, a shortcut that works on the list brings the list up first; side by side it is always there.
    fun list() { if (room == Room.One && app.screen.value != LastScreen.Screen.Home) app.home.nav.open(LastScreen.Screen.Home) }
    return when {
        // Escape is the program's while the keys go to a terminal; otherwise, as Alt and the arrow, one step back.
        // Written in the field over the list, it empties that first.
        e.key == Key.Escape && ui.finding && !home.picture.value.finding.empty -> { home.widen(); true }
        e.key == Key.Escape -> { app.window.escape(); true }
        e.isAltPressed && e.key == Key.DirectionLeft -> { app.window.back(); true }
        ctrl && e.key == Key.N -> { home.newSession(); true }
        // A stroke gets here only where no field and no terminal took it.
        ctrl && e.key == Key.F || !ctrl && !e.isAltPressed && e.key == Key.Slash -> { list(); home.side(HomeArrangement.Side.Live); ui.searching.value = true; ui.findAsked.value = true; true }
        // Home's sides with a keyboard on a phone too; on a computer the core has taken them above.
        e.isAltPressed && !ctrl && e.key == Key.One -> { list(); home.side(HomeArrangement.Side.Live); true }
        e.isAltPressed && !ctrl && e.key == Key.Two -> { list(); home.side(HomeArrangement.Side.Ended); true }
        e.isAltPressed && !ctrl && e.key == Key.Three -> { list(); home.side(HomeArrangement.Side.Settings); true }
        ctrl && e.key == Key.Tab -> { app.home.servers.stepToNext(); true }
        ctrl && e.key == Key.Comma -> { app.home.nav.open(LastScreen.Screen.Settings); true }
        ctrl && e.key == Key.K -> { list(); ui.sheet.value = HomeUi.Sheet.Servers; true }
        else -> false
    }
}

/** A file opened from a chat (the core's one viewer), over the screen it came from; Back or its own Back closes it. [openPlace]: a web page is looked at in its place. */
@Composable
private fun ViewerLayer(app: App, where: Surroundings, openPlace: (Place) -> Unit) {
    val viewing by app.manage.viewing.collectAsState()
    val v = viewing ?: return
    DisposableEffect(v) {
        val held = app.home.nav.holdBack { app.manage.closeViewer(); true }
        onDispose { held.close() }
    }
    val m = v.screen
    val p by m.picture.collectAsState()
    val nav = remember(m) { object : ManageNav { override fun go(p: Place) { app.manage.closeViewer(); openPlace(p) } } }
    Box(Modifier.fillMaxSize().background(Atlas.colors.page).semantics { testTag = "viewer" }) {
        FilePage(p, remember(m) { FileMindDoes(app, where, m) }, nav, m.server, m.path, downloadsOf(app.manage.downloads, m), remember { DownloadsMindDoes(app.manage.downloads) }) { app.manage.closeViewer() }
    }
}
