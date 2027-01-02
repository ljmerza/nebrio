package nebrio.phone

import android.app.Application
import android.content.Context
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.platform.AppPlatform
import nebrio.platform.Clock
import nebrio.platform.DirectoryBlobs
import nebrio.platform.FullDiskNote
import nebrio.platform.FullTellingFileStore
import nebrio.platform.NameResolver
import nebrio.platform.NetworkMonitor
import nebrio.platform.PhoneListener
import nebrio.platform.SystemClock
import nebrio.platform.SystemResolver
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Every part of [AppPlatform] for this phone, from Android. A test hands in its own network, clock, names
 * and key store provider; the app hands in Android's.
 */
class PhoneParts(
    val context: Context,
    val bridge: ActivityBridge = ActivityBridge(),
    network: NetworkMonitor? = null,
    val clock: Clock = SystemClock,
    val resolver: NameResolver = SystemResolver,
    val keystore: KeystoreAccess = KeystoreAccess(strongBox = hasStrongBox(context)),
    val folders: PhoneFolders = PhoneFolders(context.noBackupFilesDir, context.cacheDir),
    private val listener: PhoneListener = AndroidListener(context),
) {
    /** The parts' own work: ended by [close]. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    @Volatile var onFull: () -> Unit = {}
    @Volatile var staying: () -> Boolean = { false }

    /** The core's own small files. */
    private val files = FullTellingFileStore(folders.files.toPath(), { device.freeBytes() }, { onFull() })

    private val free = { device.freeBytes() }
    /** The phone's own small files (the app's mark, what was asked), beside the core's, never among them. */
    val own = FullTellingFileStore(folders.own.toPath(), { device.freeBytes() }, { onFull() })
    /** True when this start was the app's first on this phone. Before every part below: each reads or writes something. */
    val first: Boolean = run { folders.make(); FirstStart(context, folders, keystore).begin(files, own) }
    /** What outlives Android ending the process: the core's boxes and sheets, in the screen's saved state. */
    val saved = PhoneSavedState()
    val device = PhoneDevice(context, folders)
    val copies = LocalCopies(folders, context.contentResolver, free)
    val network: NetworkMonitor = network ?: PhoneNetwork(context).start()
    val outside = PhoneOutside(context, bridge, folders, scope)
    val clipboard = PhoneClipboard(context)
    val camera = PhoneCamera(context, bridge, own)
    val microphone = PhoneMicrophone(context, bridge, own)
    val owner = PhoneOwner(context, bridge)
    val notifications = PhoneNotificationsPart(context, bridge, own) { staying() }
    val installer = PhoneInstaller(context, bridge, folders)
    val keys = KeystoreKeys(keystore)

    val platform = AppPlatform(
        clock = clock,
        network = this.network,
        keys = keys,
        files = files,
        blobs = DirectoryBlobs(folders.blobs.toPath()),
        localFiles = copies,
        identity = Identity.of(context, own),
        device = device,
        clipboard = clipboard,
        outside = outside,
        camera = camera,
        notifications = notifications,
        installer = installer,
        photos = copies,
        resolver = resolver,
        owner = owner,
        microphone = microphone,
        listener = listener,
        savedState = saved,
        notices = PhoneNotices(context.assets),
    )

    fun close() {
        scope.cancel()
        (network as? PhoneNetwork)?.stop()
    }
}

/**
 * The app on this phone: the core [App] over [PhoneParts], and everything Android shows of it with the screen closed:
 * the notifications, the notice that keeps it connected, the widget, the shortcuts on its icon. One per
 * process, made by [PhoneProcess] (or a test), started once by whatever needs it first: the screen, a notification's
 * button, the widget, a restart of the phone.
 */
class Phone(val parts: PhoneParts, config: AppConfig = AppConfig()) {
    val context: Context get() = parts.context
    private val started = AtomicBoolean(false)

    init { clockAsSet() }

    /** Times of day as the phone's own settings have them: "16:10" or "4:10 PM". */
    fun clockAsSet() { nebrio.platform.Here.twelveHours = !android.text.format.DateFormat.is24HourFormat(context) }

    private val fullDisk = FullDiskNote { app.home.notes.say(nebrio.home.WordsHome.diskFull(desktop = false)) }

    /** Uncaught failures in the app's work: a full disk is said in words; the rest kept as crashes (the core catches the key store's). */
    private val handler = CoroutineExceptionHandler { _, t -> failed(t) }
    val app: App = App(parts.platform, CoroutineScope(SupervisorJob() + Dispatchers.Default + handler), config)
    val notifier = Notifier(context, this)
    val widgets = WidgetDrawer(context, this)
    val shortcuts = Shortcuts(context)
    val keepAlive = KeepAlive(context, this)
    val installer: PhoneInstaller get() = parts.installer
    val bridge: ActivityBridge get() = parts.bridge

    init {
        parts.onFull = fullDisk::said
        parts.staying = { app.home.choices.prefs.value.holdsLine }
    }

    fun startedApp(): Boolean = started.get()

    /** Starts the app and what follows it; again does nothing. */
    fun start(): Phone {
        if (!started.compareAndSet(false, true)) return this
        parts.device.start()
        app.start()
        val s = app.scope
        notifier.channels()
        s.launch { combine(app.home.alerts.notifications, parts.device.locked) { n, l -> n to l }.collect { (n, l) -> notifier.post(n, l) } }
        s.launch { app.connections.views.map { v -> v.all { it.live } }.distinctUntilChanged().collect { allLive -> if (allLive) notifier.dropLeftovers() } }
        s.launch { app.home.alerts.keepAlive.collect { keepAlive.follow(it) } }
        s.launch { app.home.widget.picture.collect { widgets.draw(it) } }
        s.launch { app.home.arrivals.shortcuts.collect { shortcuts.set(it) } }
        s.launch { app.home.choices.prefs.map { it.holdsLine }.distinctUntilChanged().collect { parts.notifications.recheck() } }
        s.launch { parts.device.onScreen.collect { if (it) inFront() } }
        s.launch(Dispatchers.IO) { try { parts.copies.tidy(); parts.outside.endOld() } catch (_: Exception) { } }
        return this
    }

    /** The person was away from the app, perhaps in Android's settings. What can be changed there is read anew. */
    private fun inFront() {
        parts.notifications.recheck(); parts.camera.recheck(); parts.microphone.recheck(); parts.owner.recheck()
        (parts.network as? PhoneNetwork)?.poke()
        app.manage.ownUpdate.permissionMayHaveChanged()
        installer.showWaitingQuestion()
    }

    /** Waits (a little) until [server] is connected; for a press from outside the app, which may have just started it. */
    suspend fun waitLive(server: nebrio.model.common.ServerKey, millis: Long = AnswerReceiver.LiveMillis): Boolean =
        withTimeoutOrNull(millis) { app.connections.views.first { vs -> vs.firstOrNull { it.record.key == server }?.live != false } } != null

    fun failed(t: Throwable) {
        when {
            t is java.io.IOException && FullTellingFileStore.isFull(t, parts.device.freeBytes()) -> fullDisk.said()
            else -> try { app.crashed(t) } catch (_: Throwable) { }
        }
    }

    fun close() {
        try { app.close() } catch (_: Exception) { }
        parts.close()
    }

    companion object {
        @Volatile private var made: Phone? = null
        /** How a phone is made (a test replaces it before anything starts). */
        @Volatile var maker: (Context) -> Phone = { c -> Phone(PhoneParts(c.applicationContext)) }

        /** The process's one phone, made when first needed. */
        fun of(context: Context): Phone = made ?: synchronized(this) { made ?: maker(context.applicationContext).also { made = it } }

        /** The phone if one was made (a broadcast that needs nothing made). */
        fun from(@Suppress("UNUSED_PARAMETER") context: Context): Phone? = made

        /** A test's: closes the one made, so the next is made afresh. */
        fun reset() = synchronized(this) { made?.close(); made = null }
    }
}

/** The process: a crash is kept for the debug log as the core wants (`app.crashed`), and sent nowhere. */
class PhoneProcess : Application() {
    override fun onCreate() {
        super.onCreate()
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, t ->
            try { Phone.from(this)?.app?.crashed(t) } catch (_: Throwable) { }
            before?.uncaughtException(thread, t)
        }
        // The app's own screens in front or not (made lazily: a broadcast or a test may come first).
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(a: android.app.Activity) = Phone.of(a).parts.device.activityStarted()
            override fun onActivityStopped(a: android.app.Activity) = Phone.of(a).parts.device.activityStopped()
            override fun onActivityResumed(a: android.app.Activity) = Phone.of(a).parts.device.recheckLock()
            override fun onActivityCreated(a: android.app.Activity, b: android.os.Bundle?) {}
            override fun onActivityPaused(a: android.app.Activity) {}
            override fun onActivitySaveInstanceState(a: android.app.Activity, b: android.os.Bundle) {}
            override fun onActivityDestroyed(a: android.app.Activity) {}
        })
    }
}
