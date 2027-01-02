package nebrio.desktop

import nebrio.window.WordsDesktop
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.home.WordsAlerts
import nebrio.home.WordsPairing
import nebrio.platform.AppPlatform
import nebrio.platform.Clipboard
import nebrio.platform.Clock
import nebrio.platform.DirectoryBlobs
import nebrio.platform.DirectoryFileStore
import nebrio.platform.FullDiskNote
import nebrio.platform.FullTellingFileStore
import nebrio.platform.NameResolver
import nebrio.platform.NetworkMonitor
import nebrio.platform.PageInBrowser
import nebrio.platform.SystemClock
import nebrio.platform.SystemResolver
import nebrio.screens.apps.Kept
import java.nio.file.Path
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Every part of [AppPlatform] for this computer, from the system's own programs ([programs]) and the JVM.
 * A test hands in its own folder, stand-in programs, keychain, clock, names and network; the app hands in the system's.
 */
class DesktopParts(
    val system: SystemKind,
    val folders: AppFolders,
    val programs: Programs,
    val keychain: Keychain,
    val trayAvailable: Boolean,
    val clipboard: Clipboard,
    network: ((CoroutineScope) -> NetworkMonitor)? = null,
    /** Starting with the computer and the link scheme: the packaged app's (null in a test that doesn't need them). */
    val places: SystemPlaces? = null,
    val clock: Clock = SystemClock,
    val resolver: NameResolver = SystemResolver,
    val downloads: Path = DesktopOutside.downloadsFolder(programs),
    saveAs: suspend (String) -> Path? = { null },
    /** The computer's microphone: the system's in the app; none in a test that doesn't hand in its own. */
    val microphone: DesktopMicrophone = DesktopMicrophone({ false }, { null }),
    env: Map<String, String> = System.getenv(),
    /** What to say of an older desktop app installed beside this one ([OlderDesktop]); null when there is none. */
    val older: () -> String? = { null },
) : AutoCloseable {
    /** The parts' own work (watching the network, sleep): ended by [close]. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val door = KeychainDoor(keychain, KeyFile(folders.keys))
    /** The desktop's own small files (the window's place, the installation): beside the core's, never among them. */
    val own = DirectoryFileStore(folders.desktop)
    /** The disk took no more of what the core notes down; the host says so. */
    @Volatile internal var onFull: () -> Unit = {}
    val device = DesktopDevice(folders, places = places)
    val notifications = DesktopNotifications(trayAvailable, programs)
    val copies = LocalCopies(folders)
    val opener = Opener(programs)
    val network: NetworkMonitor = network?.invoke(scope) ?: DesktopNetwork(scope, system).start()
    val outside = DesktopOutside(folders, opener, downloads, saveAs)

    val platform = AppPlatform(
        clock = clock,
        network = this.network,
        keys = DesktopKeys(door),
        files = FullTellingFileStore(folders.files, device::freeBytes, { onFull() }),
        blobs = DirectoryBlobs(folders.blobs),
        localFiles = copies,
        identity = Identity.of(own, env),
        device = device,
        clipboard = clipboard,
        outside = outside,
        camera = CameraAbsent,
        notifications = notifications,
        installer = DesktopInstaller(),
        photos = copies,
        resolver = resolver,
        microphone = microphone,
        notices = NoticesBeside(),
    )

    /** Sleep and waking: the connections are told the network is gone, then that it is a new one. */
    fun watchSleep(): SleepWatch = SleepWatch(scope, { asleep ->
        (network as? DesktopNetwork)?.asleep(asleep)
    }).start(programs)

    override fun close() {
        scope.cancel()
        programs.stopAll()
    }
}

/** What the host asks of the window (the real one in [main]; a test's record of it). */
interface WindowDoor {
    /** Shown, not minimised, in front. */
    fun show()
    fun hide()
    fun title(text: String)
}

/**
 * The app on this computer: the core [App] over [DesktopParts], its window, its tray and its alerts.
 *
 * - The window's title says what is waiting (the core's words). Alerts go to the tray as the core gives them (CS-35), only
 *   while the window isn't the one in use; where there is no tray, Settings says so (the core's `closing`).
 * - Closing the window: where there is a tray and the person keeps the app running in it (Settings' "Keep running in the
 *   tray", the core's `stay`), the app goes on in the tray; otherwise closing quits.
 * - The keychain is the core's to say and to wait for: the parts throw its `KeychainException`, and the window
 *   coming to the front is the core's "app opened", which tries a waiting keychain again.
 * - Links and shared files from outside (another start, a drop, a paste) go to the core, which asks before anything.
 * - A server's web page opens in the browser through [pages]; "Opened in your browser" with "Close it" is said then and each time the
 *   window comes to the front while one is open, and the tray's menu closes each.
 */
class DesktopHost(
    val parts: DesktopParts,
    private val window: WindowDoor,
    private val notifier: Notifier?,
    private val quitAll: () -> Unit,
    config: AppConfig = AppConfig(),
) {
    private val quitting = AtomicBoolean(false)
    private val toldStillRunning = AtomicBoolean(false)

    private val fullDisk = FullDiskNote { app.home.notes.say(nebrio.home.WordsHome.diskFull(desktop = true)) }
    /** Uncaught failures in the app's work: a full disk is said in words, the rest kept as crashes (the core catches every keychain no itself). */
    private val handler = CoroutineExceptionHandler { _, t ->
        if (t is java.io.IOException && FullTellingFileStore.isFull(t, parts.device.freeBytes())) fullDisk.said() else try { app.crashed(t) } catch (_: Throwable) { }
    }
    val app: App = App(parts.platform, CoroutineScope(SupervisorJob() + Dispatchers.Default + handler), config)
    val pages = WebPages(app, parts.platform, parts.scope, parts.opener::browse)
    val alerts: TrayAlerts? = notifier?.let { n -> TrayAlerts(n, WordsPairing.title, { opens -> app.home.alerts.moreTime(opens) }) { opens -> openAlert(opens) } }

    fun start(hidden: Boolean = false): DesktopHost {
        parts.onFull = fullDisk::said
        parts.outside.page = ::openPage
        app.start()
        app.window.tray(parts.trayAvailable)
        val s = app.scope
        parts.scope.launch(Dispatchers.IO) { parts.notifications.recheck() }
        parts.microphone.recheck(parts.scope)
        parts.scope.launch { parts.door.look(); parts.door.inFile.collect { remind() } }
        alerts?.follow(s, app.home.alerts.desktop)
        s.launch { app.home.alerts.title.collect(window::title) }
        s.launch(Dispatchers.IO) { try { parts.copies.tidy() } catch (_: Exception) { } }
        if (!hidden || !parts.trayAvailable) window.show()
        return this
    }

    /** The window is the one in use, or not (minimised, hidden, another window in front). */
    fun onScreen(front: Boolean) {
        if (front) { parts.scope.launch(Dispatchers.IO) { parts.notifications.recheck() }; parts.microphone.recheck(parts.scope) }
        parts.device.onScreenFlow.value = front
        if (front) remind()
    }

    /** Opens a server's page in the browser, and says so, or that it couldn't: in a passing note, and to whoever asked for it. */
    private fun openPage(url: String): PageInBrowser {
        val how = MutableStateFlow(PageInBrowser.State.Opening)
        val opened = object : PageInBrowser {
            @Volatile var page: WebPages.Page? = null
            override val state get() = how
            override fun close() { page?.let(pages::close) }
        }
        parts.scope.launch(Dispatchers.IO) {
            val page = pages.open(url)
            if (page == null) { how.value = PageInBrowser.State.CantOpen; app.home.notes.say(WordsDesktop.pageCantOpen); return@launch }
            opened.page = page; how.value = PageInBrowser.State.Open
            sayPage()
            pages.open.first { page !in it }
            how.value = PageInBrowser.State.Closed
        }
        return opened
    }

    /** A link the screens want opened outside: true when it is a server's page and was taken. */
    fun takePage(url: String): Boolean = pages.knows(url).also { if (it) openPage(url) }

    private fun sayPage(): Boolean {
        val newest = pages.open.value.lastOrNull() ?: return false
        app.home.notes.offer(WordsDesktop.pageOpened, WordsDesktop.closePage) { pages.close(newest) }
        return true
    }

    /** What the person is still to be told, one thing at a time, while the window is in front: said until they press OK. */
    private fun remind() {
        if (!parts.device.onScreenFlow.value || app.home.notes.now.value != null || sayPage()) return
        val words = listOf("keys_in_file" to { if (parts.door.inFile.value) WordsDesktop.keysInFile else null }, "older_app" to parts.older)
        val told = Kept.read(parts.own, ToldFile)
        for ((what, say) in words) {
            if (told != null && Kept.bool(told, what) == true) continue
            app.home.notes.offer(say() ?: continue, WordsPairing.ok) { told(what) }
            return
        }
    }

    private fun told(what: String) {
        val before = Kept.read(parts.own, ToldFile)?.members?.keys.orEmpty()
        try { Kept.write(parts.own, ToldFile, (before + what).associateWith { true }) } catch (_: java.io.IOException) { /* said again at the next start */ }
    }

    /** The person closed the window: true when the app goes on in the tray. */
    fun closeWindow(): Boolean {
        val stays = parts.trayAvailable && app.home.choices.prefs.value.holdsLine
        if (!stays) { quit(); return false }
        window.hide()
        onScreen(false)
        if (toldStillRunning.compareAndSet(false, true)) notifier?.post("still-running", WordsPairing.title, WordsAlerts.stillRunning) { showWindow() }
        return true
    }

    fun showWindow() { window.show() }

    /** A press on the tray icon: the alert it just showed (where the system's message is the icon's), else the window. */
    fun trayPressed() { (notifier as? TrayMessages)?.takeRecent()?.let { it(); return }; showWindow() }

    /** A press on an alert (or its line in the tray's menu): the window, at what it is about. */
    fun openAlert(opens: String) {
        window.show()
        app.arrive(opens)
    }

    /** Another start of the app: it shows this one, and hands over its link, which the core asks about (TS-30). */
    fun heard(ask: SingleInstance.Ask) {
        window.show()
        if (ask is SingleInstance.Ask.Link) app.window.openedLink(ask.bytes)
    }

    /** Files dropped at [x], [y] of the window (its own pixels): attached to what lies there, as if chosen. The app's own files never are (CS-30). */
    fun dropped(drops: nebrio.screens.Drops, x: Float, y: Float, files: List<java.nio.file.Path>) {
        val (refused, kept) = files.partition(parts.folders::holds)
        if (refused.isNotEmpty()) app.home.notes.say(nebrio.home.WordsArrivals.refused(refused.size))
        if (kept.isNotEmpty()) drops.dropped(app, x, y, kept.map { LocalCopies.refOf(it, picture = LocalCopies.typeOf(it).startsWith("image/")) }) else drops.left()
    }

    /** A link, or words and files from outside: the core asks the person before anything happens. */
    fun incoming(i: Incoming) {
        when (i) {
            is Incoming.Link -> app.link(i.text)
            is Incoming.Share -> app.share(i.text, i.files)
        }
    }

    /**
     * Quits: the app closed (all it keeps is on disk already; the core's `close` returns at once, telling each connection
     * to end), the tray emptied, every program it started stopped.
     */
    fun quit() {
        if (!quitting.compareAndSet(false, true)) return
        pages.closeAll()
        try { notifier?.close() } catch (_: Exception) { }
        try { app.close() } catch (_: Exception) { }
        parts.close()
        quitAll()
    }

    private companion object {
        /** Which things that are said once the person has read. */
        const val ToldFile = "told.json"
    }
}
