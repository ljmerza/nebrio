package nebrio.desktop

import nebrio.window.WordsDesktop
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.KeyShortcut
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.MenuBar
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.WindowPlacement
import androidx.compose.ui.window.WindowPosition
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import atlas.Pointing
import atlas.desktop.AppIcon
import atlas.desktop.DesktopMotion
import atlas.desktop.desktopPlatform
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import nebrio.home.SharedFile
import nebrio.home.WordsAlerts
import nebrio.home.WordsPairing
import nebrio.screens.parts.ScreensTheme
import nebrio.screens.WholeApp
import java.awt.Dimension
import java.awt.EventQueue
import java.awt.datatransfer.DataFlavor
import java.awt.dnd.DnDConstants
import java.awt.dnd.DropTarget
import java.awt.dnd.DropTargetDropEvent
import java.awt.dnd.DropTargetDragEvent
import java.awt.dnd.DropTargetEvent
import nebrio.window.OpenedLinks
import nebrio.window.WordsWindow
import java.awt.event.WindowAdapter
import java.awt.event.WindowEvent
import java.io.File
import kotlin.system.exitProcess

/**
 * The desktop app. `nebrio-desktop [--hidden] [link]`: `--hidden` is how the computer starts it (to the tray, where
 * there is one); a link (`nebrio://join#…` or the https form) goes to the one app running, this one or the first.
 * `--take-links` and `--leave` are for a package of the system ([SystemPlaces.leave]).
 */
@OptIn(FlowPreview::class)
fun main(args: Array<String>) {
    val system = SystemKind.of()
    val programs = Programs(system = system)
    val places = SystemPlaces(programs, SystemPlaces.launcherOfPackage())
    if (SystemPlaces.TakeLinks in args) exitProcess(if (places.registerLinks()) 0 else 1)
    if (SystemPlaces.Leave in args) exitProcess(if (places.leave()) 0 else 1)
    val hidden = "--hidden" in args
    val links = args.filter { !it.startsWith("--") && it.isNotBlank() }
    // The one thing that can be opened is a pairing link (TS-30); anything else is said and nothing starts.
    val link = OpenedLinks.of(links)
    if (links.isNotEmpty() && link == null) { System.err.println(WordsWindow.linkOnly); exitProcess(1) }

    // Times of day as this computer's own language and country have them: "16:10" or "4:10 PM".
    nebrio.platform.Here.twelveHours = (java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT) as? java.text.SimpleDateFormat)?.toPattern().orEmpty().any { it == 'a' || it == 'B' }
    val folders = AppFolders(SystemFolders(system)).prepare(system, programs)

    // One app at a time: a second start shows the first, hands it its link and ends.
    val instance = SingleInstance(folders)
    when (val c = instance.claim(link)) {
        is SingleInstance.Claim.Second -> {
            if (!c.told) System.err.println(WordsDesktop.notAnswering)
            exitProcess(if (c.told) 0 else 1)
        }
        is SingleInstance.Claim.First -> Unit
    }
    // Handing a link on works without a screen (above); being the app doesn't.
    if (java.awt.GraphicsEnvironment.isHeadless()) {
        System.err.println(WordsDesktop.noDisplay)
        instance.close()
        exitProcess(1)
    }

    // What has to be set before the window system starts: the system's scale on Linux, its light or dark on macOS.
    val look = SystemStyle.read(programs)
    if (system == SystemKind.Linux && System.getProperty("sun.java2d.uiScale") == null) look.uiScale?.let { System.setProperty("sun.java2d.uiScale", it.toString()) }
    if (system == SystemKind.Mac) {
        System.setProperty("apple.awt.application.appearance", "system")
        System.setProperty("apple.awt.application.name", WordsPairing.title)
    }

    places.registerLinks()

    lateinit var host: DesktopHost
    val icon = AppIcon.image(64).toAwtImage()
    val tray = TrayIconHolder(icon, onOpen = { host.trayPressed() }, onAlert = { host.openAlert(it) }, onQuit = { host.quit() },
        startsWithComputer = places::startsWithComputer, setStartWithComputer = if (places.canStartWithComputer) places::startWithComputer else null)
    val trayAvailable = TrayIconHolder.available() && tray.add(WordsAlerts.windowTitle(0, null))
    val iconFile = File(folders.desktop.toFile(), "icon.png").also { f -> if (!f.exists()) runCatching { f.writeBytes(AppIcon.png(128)) } }
    val notifier: Notifier? = when {
        !trayAvailable -> null
        system == SystemKind.Linux && programs.find("notify-send") != null -> NotifySend(programs, iconFile.absolutePath)
        else -> TrayMessages({ tray.icon })
    }

    val window = mutableStateOf<androidx.compose.ui.awt.ComposeWindow?>(null)
    val visible = mutableStateOf(false)
    val title = mutableStateOf(WordsAlerts.windowTitle(0, null))
    val door = object : WindowDoor {
        override fun show() = EventQueue.invokeLater {
            visible.value = true
            window.value?.let { w -> if (w.extendedState and java.awt.Frame.ICONIFIED != 0) w.extendedState = w.extendedState and java.awt.Frame.ICONIFIED.inv(); w.toFront(); w.requestFocus() }
        }
        override fun hide() = EventQueue.invokeLater { visible.value = false }
        override fun title(text: String) { title.value = text }
    }

    val clipboard = DesktopClipboard.system()
    val parts = DesktopParts(system, folders, programs, Keychain.forSystem(programs), trayAvailable, clipboard, places = places, older = { OlderDesktop.found(system) },
        saveAs = { name -> saveDialog(window.value, name) }, microphone = DesktopMicrophone())
    host = DesktopHost(parts, door, notifier, quitAll = {
        tray.remove(); instance.close(); exitProcess(0)
    })
    Thread.setDefaultUncaughtExceptionHandler { _, t -> runCatching { host.app.crashed(t) } }
    parts.watchSleep()
    instance.listen { ask -> host.heard(ask) }
    if (trayAvailable) host.app.scope.launch {
        combine(host.app.home.alerts.title, host.app.home.alerts.desktop, host.pages.open) { title, alerts, pages -> Triple(title, alerts, pages) }.collect { (title, alerts, pages) ->
            tray.update(title, alerts, pages.map { p -> WordsDesktop.closePageOf(p.name) to { host.pages.close(p) } })
        }
    }
    // A Mac hands links and files to the running app through these, not its command line.
    if (system == SystemKind.Mac) runCatching {
        val d = java.awt.Desktop.getDesktop()
        if (d.isSupported(java.awt.Desktop.Action.APP_OPEN_URI)) d.setOpenURIHandler { e -> host.heard(SingleInstance.Ask.Link(e.uri.toString().toByteArray())) }
        if (d.isSupported(java.awt.Desktop.Action.APP_OPEN_FILE)) d.setOpenFileHandler { e ->
            Arrivals.of(FileList(e.files), parts.copies, SharedFile.How.Shared)?.let(host::incoming)
        }
        if (d.isSupported(java.awt.Desktop.Action.APP_QUIT_HANDLER)) d.setQuitHandler { _, r -> host.quit(); r.performQuit() }
    }
    host.start(hidden)
    link?.let(host.app.window::openedLink)

    val surroundings = DesktopSurroundings(clipboard, parts.opener, system, host::takePage, DesktopSurroundings.systemDialog { window.value })
    val motion = DesktopMotion(look.lessMotion)
    val saved = WindowPlace.load(parts.own)
    val place = WindowPlace.restore(saved, WindowPlace.screens())

    application(exitProcessOnExit = false) {
        val state = rememberWindowState(
            placement = if (place.maximized) WindowPlacement.Maximized else WindowPlacement.Floating,
            position = WindowPosition(place.x.dp, place.y.dp),
            size = DpSize(place.w.dp, place.h.dp),
        )
        Window(
            onCloseRequest = { host.closeWindow() },
            visible = visible.value,
            title = title.value,
            icon = remember { BitmapPainter(AppIcon.image(256)) },
            state = state,
            onPreviewKeyEvent = { e ->
                if (e.type != KeyEventType.KeyDown) return@Window false
                // Keys that go to a terminal are its program's, these too (as the line under it says); ⌘ never is.
                if (system != SystemKind.Mac && surroundings.keysInTerminal) return@Window false
                val cmd = if (system == SystemKind.Mac) e.isMetaPressed else e.isCtrlPressed
                when {
                    cmd && !e.isShiftPressed && e.key == Key.Q -> { host.quit(); true }
                    cmd && !e.isShiftPressed && e.key == Key.W -> { host.closeWindow(); true }
                    // Files or a picture pasted go to the share sheet; words are left to the text field that has focus.
                    cmd && e.key == Key.V -> {
                        val t = runCatching { java.awt.Toolkit.getDefaultToolkit().systemClipboard.getContents(null) }.getOrNull()
                        t?.let { Arrivals.pasted(it, parts.copies) }?.let { host.incoming(it); true } ?: false
                    }
                    else -> false
                }
            },
        ) {
            LaunchedEffect(Unit) {
                val w = this@Window.window
                window.value = w
                w.minimumSize = Dimension(WindowPlace.LeastW, WindowPlace.LeastH)
                w.addWindowFocusListener(object : WindowAdapter() {
                    override fun windowGainedFocus(e: WindowEvent) { motion.visible = true; host.onScreen(true) }
                    override fun windowLostFocus(e: WindowEvent) { host.onScreen(false) }
                })
                w.addWindowStateListener { e -> val iconified = e.newState and java.awt.Frame.ICONIFIED != 0; motion.visible = !iconified; if (iconified) host.onScreen(false) }
                w.addComponentListener(object : java.awt.event.ComponentAdapter() {
                    override fun componentHidden(e: java.awt.event.ComponentEvent) { motion.visible = false; host.onScreen(false) }
                })
                // Files dropped are attached to the session or the form they are let go over; words and pictures go to the share sheet.
                w.contentPane.dropTarget = object : DropTarget() {
                    private fun px(p: java.awt.Point) = (w.graphicsConfiguration?.defaultTransform?.scaleX?.toFloat() ?: 1f).let { k -> p.x * k to p.y * k }
                    private fun over(e: DropTargetDragEvent) { if (Arrivals.mayBeFiles(e.currentDataFlavors)) px(e.location).let { (x, y) -> surroundings.drops.over(x, y) } }
                    override fun dragEnter(e: DropTargetDragEvent) = over(e)
                    override fun dragOver(e: DropTargetDragEvent) = over(e)
                    override fun dragExit(e: DropTargetEvent) = surroundings.drops.left()
                    override fun drop(e: DropTargetDropEvent) {
                        e.acceptDrop(DnDConstants.ACTION_COPY)
                        val files = runCatching { Arrivals.files(e.transferable) }.getOrDefault(emptyList())
                        if (files.isNotEmpty()) {
                            val (x, y) = px(e.location)
                            host.dropped(surroundings.drops, x, y, files.map { it.toPath() }); e.dropComplete(true); return
                        }
                        surroundings.drops.left()
                        val got = runCatching { Arrivals.of(e.transferable, parts.copies, SharedFile.How.Dropped) }.getOrNull()
                        got?.let(host::incoming)
                        e.dropComplete(got != null)
                    }
                }
            }
            // The window's place, kept as it changes (on a screen that is gone, it comes back on one that is there).
            LaunchedEffect(state) {
                var floating = saved?.takeIf { !it.maximized } ?: place
                snapshotFlow { Triple(state.placement, state.position, state.size) }.debounce(600).collect { (p, pos, size) ->
                    if (p == WindowPlacement.Floating && pos is WindowPosition.Absolute)
                        floating = Place(pos.x.value.toInt(), pos.y.value.toInt(), size.width.value.toInt(), size.height.value.toInt())
                    runCatching { WindowPlace.save(parts.own, floating.copy(maximized = p == WindowPlacement.Maximized)) }
                }
            }
            if (system == SystemKind.Mac) MenuBar {
                Menu(WordsPairing.title) {
                    Item(WordsAlerts.trayCloseWindow, shortcut = KeyShortcut(Key.W, meta = true)) { host.closeWindow() }
                    Item(WordsAlerts.trayQuit, shortcut = KeyShortcut(Key.Q, meta = true)) { host.quit() }
                }
            }
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale * look.textScale)) {
                ScreensTheme(platform = remember { desktopPlatform(motion) }, pointing = Pointing.Pointer) {
                    WholeApp(host.app, surroundings)
                }
            }
        }
    }
}

/**
 * The system's dialog for saving a file under a name the person chooses; null when they don't. It is shown on the window's
 * thread; anywhere else the caller is suspended (not blocked) until the person answers (`handOver`).
 */
private suspend fun saveDialog(owner: java.awt.Frame?, suggested: String): java.nio.file.Path? {
    if (java.awt.GraphicsEnvironment.isHeadless()) return null
    fun ask(): java.nio.file.Path? {
        val d = java.awt.FileDialog(owner, suggested, java.awt.FileDialog.SAVE)
        d.file = suggested
        d.isVisible = true
        val f = d.file; val dir = d.directory
        return if (f != null && dir != null) File(dir, f).toPath() else null
    }
    if (EventQueue.isDispatchThread()) return ask()
    return kotlinx.coroutines.suspendCancellableCoroutine { c -> EventQueue.invokeLater { c.resumeWith(runCatching { ask() }) } }
}

/** Files handed over by the system (macOS's open-file), as a drop would hold them. */
private class FileList(private val files: List<File>) : java.awt.datatransfer.Transferable {
    override fun getTransferDataFlavors() = arrayOf(DataFlavor.javaFileListFlavor)
    override fun isDataFlavorSupported(f: DataFlavor) = f == DataFlavor.javaFileListFlavor
    override fun getTransferData(f: DataFlavor): Any = files
}
