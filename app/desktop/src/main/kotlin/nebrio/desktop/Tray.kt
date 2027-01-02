package nebrio.desktop

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.home.DesktopAlert
import nebrio.home.WordsAlerts
import nebrio.home.WordsPairing
import java.awt.CheckboxMenuItem
import java.awt.MenuItem
import java.awt.PopupMenu
import java.awt.SystemTray
import java.awt.TrayIcon
import java.awt.image.BufferedImage
import java.util.concurrent.ConcurrentHashMap

/** Raises an alert by the system's own way; [click] when the person presses it (where the system tells). */
interface Notifier {
    fun post(id: String, title: String, text: String, click: () -> Unit)
    /** The same with one button, [button], in the app's words; where the system's alerts have none it is shown without. */
    fun post(id: String, title: String, text: String, click: () -> Unit, button: String, press: () -> Unit) = post(id, title, text, click)
    fun withdraw(id: String) {}
    fun close() {}
}

/**
 * Linux: `notify-send`, the desktop's own notifications, waiting for the press on "Open" (`--wait`, an action). An older
 * `notify-send` without actions shows it without the press. The text goes after `--`, escaped for the markup some
 * notification servers read. A notification waiting for its press is stopped when it goes or the app quits.
 */
class NotifySend(private val programs: Programs, private val icon: String?) : Notifier {
    private val waiting = ConcurrentHashMap<String, Process>()
    @Volatile private var actions = true

    override fun post(id: String, title: String, text: String, click: () -> Unit) = send(id, title, text, click, null) { }
    override fun post(id: String, title: String, text: String, click: () -> Unit, button: String, press: () -> Unit) = send(id, title, text, click, button, press)

    private fun send(id: String, title: String, text: String, click: () -> Unit, button: String?, press: () -> Unit) {
        withdraw(id)
        val base = listOf("--app-name=${WordsPairing.title}") + (icon?.let { listOf("--icon=$it") } ?: emptyList())
        val body = listOf("--", title, escape(text))
        if (actions) {
            val heard = java.util.concurrent.atomic.AtomicBoolean(false)
            val p = programs.start("notify-send", base + listOf("--action=default=${WordsAlerts.trayPressed}") + listOfNotNull(button?.let { "--action=button=$it" }) + "--wait" + body, { line ->
                if (line.trim() == "default") click()
                if (line.trim() == "button") press()
                if (line.contains("Unknown option", true) || line.contains("unrecognized option", true)) heard.set(true)
            }, { ended ->
                // One that was stopped is out of the list already, and the next one may stand there under the same id.
                if (ended !is Ran.WasStopped) waiting.remove(id)
                // The tray answers at once or not at all.
                if (ended is Ran.SaysNo && heard.get()) { actions = false; programs.run("notify-send", base + body, timeoutMillis = 5_000) }
            })
            if (p != null) waiting[id] = p
        } else programs.run("notify-send", base + body, timeoutMillis = 5_000)
    }

    override fun withdraw(id: String) { waiting.remove(id)?.let(programs::stop) }
    override fun close() { waiting.keys.toList().forEach(::withdraw) }

    companion object {
        fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    }
}

/** macOS, Windows, and Linux without `notify-send`: the tray icon's own message; a press on it opens the newest alert. */
class TrayMessages(private val icon: () -> TrayIcon?, private val now: () -> Long = { System.nanoTime() / 1_000_000 }) : Notifier {
    @Volatile private var last: Pair<() -> Unit, Long>? = null
    override fun post(id: String, title: String, text: String, click: () -> Unit) {
        last = click to now()
        icon()?.displayMessage(title, text, TrayIcon.MessageType.NONE)
    }
    override fun withdraw(id: String) { last = null }
    /** What a press on the icon opens, once: the message, while it may still be in sight (its press reaches the icon). Later the window is meant. */
    fun takeRecent(): (() -> Unit)? = last?.takeIf { now() - it.second < InSightMillis }?.first.also { last = null }

    private companion object {
        /** Windows leaves a message for 5 seconds by itself and up to 5 minutes by the person's setting, a Mac's banner goes sooner: half a minute covers one that was looked for. */
        const val InSightMillis = 30_000L
    }
}

/**
 * The tray's alerts exactly as `app.home.alerts.desktop` gives them: who is asking, never what would run
 * (CS-35), no answer on them; each raised once while it lasts, withdrawn when it goes, raised again if it comes back later.
 * A press opens what it is about ([open] gets the arrival id the core issued). The word before an isolated session's end has
 * a button that gives it more time ([moreTime], with the same id), where the system's alerts have one.
 */
class TrayAlerts(private val notifier: Notifier, private val title: String, private val moreTime: (String) -> Unit = {}, private val open: (String) -> Unit) {
    private val shown = LinkedHashMap<String, DesktopAlert>()
    private val lock = Any()

    fun follow(scope: CoroutineScope, alerts: StateFlow<List<DesktopAlert>>) = scope.launch { alerts.collect(::show) }

    fun show(now: List<DesktopAlert>) = synchronized(lock) {
        val ids = now.map { it.id }.toSet()
        shown.keys.filter { it !in ids }.forEach { shown.remove(it); notifier.withdraw(it) }
        for (a in now) if (a.id !in shown) {
            shown[a.id] = a
            val b = a.moreTime
            if (b == null) notifier.post(a.id, title, a.text) { open(a.opens) }
            else notifier.post(a.id, title, a.text, { open(a.opens) }, b.label) { moreTime(a.opens) }
        }
    }

    fun current(): List<DesktopAlert> = synchronized(lock) { shown.values.toList() }
}

/**
 * The tray icon and its menu, drawn by the system (AWT's tray): open the window, each alert waiting, a line that closes each page open
 * in the browser, starting
 * with the computer (only when the person ticks it), quit. Its tooltip is the window's title, which counts what is waiting.
 */
class TrayIconHolder(
    private val image: BufferedImage,
    private val onOpen: () -> Unit,
    private val onAlert: (String) -> Unit,
    private val onQuit: () -> Unit,
    private val startsWithComputer: () -> Boolean,
    private val setStartWithComputer: ((Boolean) -> Boolean)?,
) {
    @Volatile var icon: TrayIcon? = null
        private set

    /** Puts the icon in the tray; false where there is no tray to put it in. */
    fun add(tooltip: String): Boolean = try {
        if (!SystemTray.isSupported()) false else {
            val t = TrayIcon(image, tooltip, menu(emptyList(), emptyList())).apply { isImageAutoSize = true; addActionListener { onOpen() } }
            SystemTray.getSystemTray().add(t)
            icon = t
            true
        }
    } catch (_: Exception) { false }

    fun update(tooltip: String, alerts: List<DesktopAlert>, pages: List<Pair<String, () -> Unit>> = emptyList()) {
        val t = icon ?: return
        java.awt.EventQueue.invokeLater { t.toolTip = tooltip; t.popupMenu = menu(alerts, pages) }
    }

    fun remove() { icon?.let { i -> try { SystemTray.getSystemTray().remove(i) } catch (_: Exception) { } }; icon = null }

    private fun menu(alerts: List<DesktopAlert>, pages: List<Pair<String, () -> Unit>>): PopupMenu = PopupMenu().apply {
        add(MenuItem(WordsAlerts.trayPressed).apply { addActionListener { onOpen() } })
        if (alerts.isNotEmpty()) {
            addSeparator()
            for (a in alerts) add(MenuItem(a.text).apply { addActionListener { onAlert(a.opens) } })
        }
        if (pages.isNotEmpty()) {
            addSeparator()
            for ((words, close) in pages) add(MenuItem(words).apply { addActionListener { close() } })
        }
        addSeparator()
        add(CheckboxMenuItem(WordsAlerts.startWithComputer, startsWithComputer()).apply {
            isEnabled = setStartWithComputer != null
            addItemListener { e -> val on = e.stateChange == java.awt.event.ItemEvent.SELECTED; state = setStartWithComputer?.invoke(on)?.let { ok -> if (ok) on else !on } ?: false }
        })
        add(MenuItem(WordsAlerts.trayQuit).apply { addActionListener { onQuit() } })
    }

    companion object {
        fun available(): Boolean = try { !java.awt.GraphicsEnvironment.isHeadless() && SystemTray.isSupported() } catch (_: Throwable) { false }
    }
}
