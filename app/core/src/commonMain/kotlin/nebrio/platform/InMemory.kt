/**
 * Plain in-memory versions of the platform interfaces, for tests. [SoftwareDeviceKeys] is
 * also what a JVM desktop without a usable keychain would use for its key (its key then lives only as long as the
 * process, so the desktop wraps it).
 */
package nebrio.platform

import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import nebrio.model.common.LocalAt
import nebrio.model.connection.NetworkSeen
import java.security.KeyPairGenerator
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume

/**
 * A test's own time. Nothing moves until the test calls [advanceBy] or [advanceTo]; every wait in this piece then
 * wakes in time order. Thread-safe: the code under test runs on real threads (loopback sockets), the test on its own.
 */
class VirtualClock(start: LocalAt = 1_797_000_000_000L) : Clock {
    private val lock = Any()
    private var time = start
    private val waiters = ArrayList<Waiter>()

    private class Waiter(val at: LocalAt, val cont: CancellableContinuation<Unit>)

    override fun now(): LocalAt = synchronized(lock) { time }

    override suspend fun delayUntil(at: LocalAt) {
        synchronized(lock) { if (at <= time) return }
        suspendCancellableCoroutine { cont ->
            val w = Waiter(at, cont)
            val ready = synchronized(lock) {
                if (at <= time) true else { waiters.add(w); false }
            }
            if (ready) cont.resume(Unit) else cont.invokeOnCancellation { synchronized(lock) { waiters.remove(w) } }
        }
    }

    fun advanceBy(millis: Long) = advanceTo(now() + millis)

    /** Moves to [target], waking each wait due by then, earliest first. */
    fun advanceTo(target: LocalAt) {
        while (true) {
            val due = synchronized(lock) {
                val next = waiters.filter { it.at <= target }.minByOrNull { it.at }
                if (next == null) { if (target > time) time = target; return }
                if (next.at > time) time = next.at
                val all = waiters.filter { it.at <= time }
                waiters.removeAll(all.toSet())
                all
            }
            for (w in due) if (w.cont.isActive) w.cont.resume(Unit)
            woke?.invoke(now())
        }
    }

    /**
     * For tests only: called by [advanceTo] after it has woken the waits due at a moment, before it goes on. A test
     * lets what woke run there, as a computer would that is slow to give the mover of the clock its turn back.
     */
    @Volatile internal var woke: ((LocalAt) -> Unit)? = null

    /** How many waits are pending (tests use it to know a wait has begun). */
    fun pendingWaits(): Int = synchronized(lock) { waiters.size }

    fun nextWakeAt(): LocalAt? = synchronized(lock) { waiters.minOfOrNull { it.at } }

    /** For tests only: whether something waits for [at]. */
    internal fun waitsAt(at: LocalAt): Boolean = waitingAt(at) > 0

    /** For tests only: how many wait for [at]. */
    internal fun waitingAt(at: LocalAt): Int = synchronized(lock) { waiters.count { it.at == at } }
}

/** The network as a test sets it. */
class InMemoryNetwork(initial: NetworkState = NetworkState(NetworkSeen.Kind.Wifi)) : NetworkMonitor {
    private val flow = MutableStateFlow(initial)
    override val state: StateFlow<NetworkState> get() = flow

    fun set(state: NetworkState) { flow.value = state.copy(generation = flow.value.generation + 1) }
    fun update(change: (NetworkState) -> NetworkState) = set(change(flow.value))
}

/**
 * How an in-memory keychain misbehaves, as a test sets it: [failing] is thrown by every call (a
 * [KeychainException] or anything else); while [hanging], every call blocks its thread and never answers, as a keychain
 * that hangs does (the answer it would have given comes only once [hanging] is false again). [asked] counts the calls.
 */
open class KeychainFaults {
    @Volatile var failing: Exception? = null
    @Volatile var hanging = false
    val asked = java.util.concurrent.atomic.AtomicInteger()
    /** How many calls are blocked in [hanging] now. */
    val hung = java.util.concurrent.atomic.AtomicInteger()
    protected fun faults() {
        asked.incrementAndGet()
        if (hanging) {
            hung.incrementAndGet()
            try { while (hanging) Thread.sleep(2) } finally { hung.decrementAndGet() }
        }
        failing?.let { throw it }
    }
}

/** EC P-256 keys made in software and held in memory. */
class SoftwareDeviceKeys : KeychainFaults(), DeviceKeys {
    private val keys = ConcurrentHashMap<String, DeviceKey>()
    var made = 0
        private set
    /** What is wrong with the keychain, as the platform would tell it; a test sets it (the default: nothing). */
    val keychainFlow = MutableStateFlow<nebrio.model.connection.KeychainTrouble?>(null)
    override val keychain: StateFlow<nebrio.model.connection.KeychainTrouble?> get() = keychainFlow
    /** A computer without a keychain: the key lies in a file. */
    @Volatile override var inFile = false
    /** Makes every question throw, as a locked keychain. */
    @Volatile var locked = false
    /** [existing] gives back another key than the one kept, as a keychain that lies would. */
    @Volatile var givesAnother = false

    override suspend fun keyPair(alias: String): DeviceKey { faults(); shut(); return keys.computeIfAbsent(alias) { made++; newKey(alias) } }

    override suspend fun existing(alias: String): DeviceKey? {
        faults(); shut()
        val k = keys[alias] ?: return null
        return if (givesAnother) newKey(alias) else k
    }
    override suspend fun delete(alias: String) { faults(); keys.remove(alias) }
    fun has(alias: String) = keys.containsKey(alias)
    private fun shut() { if (locked) throw KeychainLockedException() }

    private fun newKey(alias: String): DeviceKey {
        val gen = KeyPairGenerator.getInstance("EC")
        gen.initialize(ECGenParameterSpec("secp256r1"))
        val kp = gen.generateKeyPair()
        return DeviceKey(alias, kp.public, kp.private)
    }
}

/** Thrown by a store a test has "stopped" between two steps. */
class StoppedException : RuntimeException("stopped")

/**
 * Files in memory, written in the two steps a real atomic write has (the file beside, then the rename), so a test can
 * stop it between any two steps ([stopAfterSteps]) and look at what a restart would find ([survivor]).
 */
class InMemoryFileStore private constructor(private val files: LinkedHashMap<String, ByteArray>) : FileStore {
    constructor() : this(LinkedHashMap())

    private val lock = Any()
    private var steps = 0L
    private var stopAt: Long = Long.MAX_VALUE
    @Volatile var stopped = false
        private set
    private var tmpCounter = 0
    /** Nothing more fits on the disk: a write fails, and what was there stays. */
    @Volatile var full = false

    /** Every step after the next [n] fails, as if the app had been killed there. */
    fun stopAfterSteps(n: Long) = synchronized(lock) { stopAt = steps + n }

    fun stepsTaken(): Long = synchronized(lock) { steps }

    private fun step() {
        if (stopped) throw StoppedException()
        steps++
        if (steps > stopAt) { stopped = true; throw StoppedException() }
    }

    /** What a fresh start would find on "disk": every whole file, and the leftovers beside them. */
    fun survivor(): InMemoryFileStore = synchronized(lock) {
        InMemoryFileStore(LinkedHashMap(files.mapValues { it.value.copyOf() }))
    }

    override fun read(name: String): ByteArray? = synchronized(lock) {
        if (stopped) throw StoppedException()
        files[name]?.copyOf()
    }

    override fun write(name: String, bytes: ByteArray) = synchronized(lock) {
        if (full) throw java.io.IOException("No space left on device")
        val tmp = "$name.tmp-${tmpCounter++}"
        step()
        files[tmp] = bytes.copyOf()
        step()
        files.remove(tmp)
        files[name] = bytes.copyOf()
    }

    override fun delete(name: String) = synchronized(lock) {
        step()
        files.remove(name); Unit
    }

    override fun setAside(name: String, at: LocalAt) = synchronized(lock) {
        step()
        val b = files.remove(name) ?: return@synchronized
        files["$name.damaged-$at"] = b
    }

    override fun list(): List<String> = synchronized(lock) {
        if (stopped) throw StoppedException()
        files.keys.toList()
    }

    /** For tests: put raw bytes as if found on disk. */
    fun plant(name: String, bytes: ByteArray) = synchronized(lock) { files[name] = bytes.copyOf() }
}

class InMemoryLocalFiles : LocalFiles {
    private val files = java.util.concurrent.ConcurrentHashMap<String, ByteArray>()
    fun put(ref: String, bytes: ByteArray) { files[ref] = bytes }
    override fun length(ref: String): Long? = files[ref]?.size?.toLong()
    override fun read(ref: String, offset: Long, max: Int): ByteArray {
        val b = files[ref] ?: return ByteArray(0)
        if (offset >= b.size) return ByteArray(0)
        return b.copyOfRange(offset.toInt(), minOf(b.size, offset.toInt() + max))
    }
}

class InMemoryBlobs : Blobs {
    private val lock = Any()
    private val map = LinkedHashMap<String, java.io.ByteArrayOutputStream>()
    override fun size(name: String): Long? = synchronized(lock) { map[name]?.size()?.toLong() }
    /** The disk is full: nothing more can be written, as the system would say it. */
    @Volatile var full = false
    override fun append(name: String, bytes: ByteArray, off: Int, len: Int) = synchronized(lock) { if (full) throw java.io.IOException("No space left on device"); map.getOrPut(name) { java.io.ByteArrayOutputStream() }.write(bytes, off, len) }
    override fun write(name: String, bytes: ByteArray) = synchronized(lock) { map[name] = java.io.ByteArrayOutputStream().also { it.write(bytes) } }
    override fun read(name: String): ByteArray? = synchronized(lock) { map[name]?.toByteArray() }
    override fun open(name: String): InputStream? = read(name)?.let(::ByteArrayInputStream)
    override fun delete(name: String) { synchronized(lock) { map.remove(name) } }
    override fun list(): List<String> = synchronized(lock) { map.keys.toList() }
}

// ---------------------------------------------------------------------------------------------------------------------
// The device side, as values a test sets

class InMemoryDevice(
    override val desktop: Boolean = false,
    override val zone: java.time.ZoneId = java.time.ZoneId.of("Europe/London"),
) : Device {
    val lockedFlow = MutableStateFlow(false)
    override val locked: StateFlow<Boolean> get() = lockedFlow
    val onScreenFlow = MutableStateFlow(false)
    override val onScreen: StateFlow<Boolean> get() = onScreenFlow
    @Volatile var free = 8L * 1024 * 1024 * 1024
    override fun freeBytes(): Long = free
    /** The app's own content provider; anything under it, or a bare file path, is the app's own. */
    @Volatile var ownAuthority = "content://nebrio.files/"
    override fun ownFile(uri: String): Boolean = uri.startsWith(ownAuthority) || uri.startsWith("file:") || uri.startsWith("/")
    /** A launcher to start with the computer (a desktop's); a test sets whether there is one and whether it takes a change. */
    @Volatile var launcher = false
    @Volatile var launcherTakes = true
    @Volatile var starts = false
    override val canStartWithComputer: Boolean get() = desktop && launcher
    override val startsWithComputer: Boolean get() = starts
    override fun startWithComputer(on: Boolean): Boolean { if (!canStartWithComputer || !launcherTakes) return false; starts = on; return true }
}

class InMemoryClipboard : Clipboard {
    val copied = java.util.concurrent.CopyOnWriteArrayList<String>()
    /** What Paste would read. */
    @Volatile var clipboard: String? = null
    override fun copy(text: String) { copied += text; clipboard = text }
    override fun text(): String? = clipboard
}

class InMemoryOutside(private val blobs: Blobs? = null) : Outside {
    val opened = java.util.concurrent.CopyOnWriteArrayList<String>()
    val openedInApp = java.util.concurrent.CopyOnWriteArrayList<String>()
    class Handed(val blob: String, val name: String, val mime: String?, val purpose: nebrio.model.files.Download.Purpose, val bytes: ByteArray?)
    val handed = java.util.concurrent.CopyOnWriteArrayList<Handed>()
    val foldersOpened = java.util.concurrent.CopyOnWriteArrayList<String>()
    override fun openWeb(url: String) { opened += url }
    /** Set by a test: this platform watches the page for the way back; what it opened, with the prefix and whom to hand it. */
    @Volatile override var catchesSignIn: Boolean = false
    class SignInPage(val url: String, val prefix: String, val caught: (String) -> Boolean)
    val signIns = java.util.concurrent.CopyOnWriteArrayList<SignInPage>()
    override fun showSignInPage(url: String, catchPrefix: String, caught: (String) -> Boolean) { signIns += SignInPage(url, catchPrefix, caught) }
    override fun openInApp(url: String) { openedInApp += url }
    /** Set by a test: pages go to the browser, as on a computer; it says itself how each one goes. */
    @Volatile var hasBrowser = false
    /** How a page in the browser begins. */
    @Volatile var browserBegins: PageInBrowser.State = PageInBrowser.State.Opening
    class InBrowser(val url: String, begins: PageInBrowser.State = PageInBrowser.State.Opening) : PageInBrowser { override val state = MutableStateFlow(begins); override fun close() { state.value = PageInBrowser.State.Closed } }
    val inBrowser = java.util.concurrent.CopyOnWriteArrayList<InBrowser>()
    override fun openInBrowser(url: String): PageInBrowser? = if (hasBrowser) InBrowser(url, browserBegins).also { inBrowser += it } else null
    override fun hand(blob: String, name: String, mime: String?, purpose: nebrio.model.files.Download.Purpose): Boolean {
        handed += Handed(blob, name, mime, purpose, blobs?.read(blob)); return true
    }
    override fun openFolderOf(blob: String) { foldersOpened += blob }
    /**
     * While set, [handOver] waits for it as a computer's "Save as" waits for the person, and answers what it is
     * completed with; [waiting] counts those waiting now.
     */
    @Volatile var person: kotlinx.coroutines.CompletableDeferred<Boolean>? = null
    val waiting = java.util.concurrent.atomic.AtomicInteger()
    override suspend fun handOver(blob: String, name: String, mime: String?, purpose: nebrio.model.files.Download.Purpose): Boolean {
        val p = person ?: return hand(blob, name, mime, purpose)
        waiting.incrementAndGet()
        val took = try { p.await() } finally { waiting.decrementAndGet() }
        if (took) handed += Handed(blob, name, mime, purpose, blobs?.read(blob))
        return took
    }
}

class InMemoryCamera(initial: CameraState = CameraState.Unasked) : Camera {
    val stateFlow = MutableStateFlow(initial)
    override val state: StateFlow<CameraState> get() = stateFlow
    /** What the camera question will be answered with. */
    @Volatile var answer: CameraState = CameraState.Granted
    @Volatile var asked = 0
    override suspend fun ask(): CameraState { asked++; stateFlow.value = answer; return answer }
}

class InMemoryNotifications(
    @Volatile override var needAsking: Boolean = true,
    @Volatile override var trayAvailable: Boolean = true,
) : Notifications {
    @Volatile var answer = true
    @Volatile var asked = 0
    override suspend fun ask(): Boolean { asked++; return answer }
    /** What the system holds back; a test sets it. */
    val holdsFlow = MutableStateFlow<Set<SystemHold>>(emptySet())
    override val holds: StateFlow<Set<SystemHold>> get() = holdsFlow
    /** The places in the system opened, in order. */
    val mendOpened = java.util.concurrent.CopyOnWriteArrayList<SystemHold>()
    override fun openMend(hold: SystemHold) { mendOpened += hold }
    /** The system refused notifications for good; a test sets it. */
    val refusedFlow = MutableStateFlow(false)
    override val refusedForGood: StateFlow<Boolean> get() = refusedFlow
}

/** The installer in tests: records what was asked; the test answers. */
class InMemoryInstaller(private val blobs: Blobs? = null, override val applicationId: String = "dev.nebrio.app") : Installer {
    @Volatile var mayInstall = true
    @Volatile var permissionPageOpened = 0
    /** What a downloaded file is, as Android reads it; null = not an app. */
    @Volatile var inspectAs: (ByteArray) -> InstalledApp? = { InstalledApp(applicationId, Long.MAX_VALUE, "next") }
    @Volatile var answer = kotlinx.coroutines.CompletableDeferred<InstallEnd>()
    val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
    override fun canInstallApps(): Boolean = mayInstall
    override fun openPermissionPage() { permissionPageOpened++ }
    override fun inspect(blob: String): InstalledApp? = blobs?.read(blob)?.let(inspectAs)
    override suspend fun install(blob: String): InstallEnd { asked += blob; return answer.await() }
    /** Android's question waits for the app to be in front; a test sets it. */
    val waitingFlow = MutableStateFlow(false)
    override val waitingForFront: StateFlow<Boolean> get() = waitingFlow
}

/** Photos ready at once; a ref in [unreadable] can't be read. */
class InMemoryPhotos : Photos {
    val unreadable: MutableSet<String> = ConcurrentHashMap.newKeySet()
    override suspend fun prepare(file: nebrio.talk.LocalFileRef): nebrio.talk.LocalFileRef? = if (file.ref in unreadable) null else file
    /** Files that are no longer there (a share's grant gone with the process). */
    val gone: MutableSet<String> = ConcurrentHashMap.newKeySet()
    override fun remains(file: nebrio.talk.LocalFileRef): Boolean = file.ref !in gone && file.ref !in unreadable
}

/**
 * The system's saved state in a test: [keep] holds the latest; [killed] is the system ending the process and
 * bringing its task back (what was kept is handed to [restored]); [phoneRestarted] loses it, as a restart does.
 */
class InMemorySavedState : SavedState {
    @Volatile var kept: ByteArray? = null
        private set
    val restoredFlow = MutableStateFlow<ByteArray?>(null)
    override val restored: StateFlow<ByteArray?> get() = restoredFlow
    override fun keep(bytes: ByteArray) { kept = bytes.copyOf() }
    /** The process was ended by the system; when it comes back, what was kept is given back. */
    fun killed() { restoredFlow.value = kept?.copyOf() }
    /** The phone restarted (or the person closed the app): nothing comes back. */
    fun phoneRestarted() { kept = null; restoredFlow.value = null }
    /** What was kept, as text (it is JSON), for tests. */
    fun text(): String? = kept?.toString(Charsets.UTF_8)
}

/** In words unless [how] says otherwise; then [answers] says what the system's own question came to. */
class InMemoryOwnerHand : OwnerHand {
    @Volatile override var how: nebrio.model.device.OwnerAskedBy = nebrio.model.device.OwnerAskedBy.Words
    @Volatile var answers: suspend (String) -> OwnerHand.Answer = { OwnerHand.Answer.CantAsk }
    val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
    override suspend fun sure(title: String): OwnerHand.Answer { asked += title; return answers(title) }
}

/** A microphone a test speaks into with [say]. */
class InMemoryMicrophone(first: Microphone.State = Microphone.State.None) : Microphone {
    override val state = MutableStateFlow(first)
    @Volatile var allows = true
    @Volatile var works = true
    @Volatile private var heard: ((ByteArray) -> Unit)? = null
    @Volatile private var ended: (() -> Unit)? = null
    val listening: Boolean get() = heard != null
    val times = java.util.concurrent.atomic.AtomicInteger()
    override suspend fun ask(): Microphone.State { state.value = if (allows) Microphone.State.Granted else Microphone.State.Refused; return state.value }
    override fun listen(heard: (ByteArray) -> Unit, ended: () -> Unit): Microphone.Listening? {
        if (!works) return null
        times.incrementAndGet(); this.heard = heard; this.ended = ended
        return object : Microphone.Listening { override fun stop() { if (this@InMemoryMicrophone.heard === heard) { this@InMemoryMicrophone.heard = null; this@InMemoryMicrophone.ended = null } } }
    }
    fun say(samples: ByteArray) { heard?.invoke(samples) }
    /** The system took it away. */
    fun end() { val e = ended; heard = null; ended = null; e?.invoke() }
}

/** The phone's own listener, saying what a test tells it to. */
class InMemoryPhoneListener : PhoneListener {
    @Volatile var online = PhoneListener.Can.No
    @Volatile var offline = PhoneListener.Can.No
    @Volatile override var takesSound = false
    class Begun(val offline: Boolean, val language: String?, val before: ByteArray?, private val on: (PhoneListener.Heard) -> Unit) : PhoneListener.Take {
        val sound = java.util.concurrent.CopyOnWriteArrayList<ByteArray>()
        @Volatile var stopped = false
        @Volatile var dropped = false
        fun words(text: String) = on(PhoneListener.Heard.Words(text))
        fun done(text: String) = on(PhoneListener.Heard.Done(text))
        fun fail() = on(PhoneListener.Heard.Failed)
        override fun sound(samples: ByteArray) { sound += samples }
        override fun stop() { stopped = true }
        override fun drop() { dropped = true }
    }
    val takes = java.util.concurrent.CopyOnWriteArrayList<Begun>()
    override fun can(offline: Boolean, language: String?) = if (offline) this.offline else online
    override fun listen(offline: Boolean, language: String?, before: ByteArray?, on: (PhoneListener.Heard) -> Unit): PhoneListener.Take = Begun(offline, language, before, on).also { takes += it }
}

/** Notices as a release lays them beside the app: [files] by their paths in the folder. */
class InMemoryNotices(@Volatile var files: Map<String, String> = Small) : NoticesFolder {
    override fun read(path: String): String? = files[path]
    override fun licences(): List<String> = files.keys.filter { it.startsWith("licences/") }.map { it.removePrefix("licences/") }
    companion object {
        /** Two things, one with a text of its own. */
        val Small = mapOf(
            "NOTICES" to "What others made that is in Nebrio.\n\nTidewater 1.4\nCopyright 2019 The Tidewater authors\n\nLantern Sans 2.0\nCopyright 2021 Mira Oduya\n",
            "notices.json" to """{"parts":[{"name":"Tidewater","version":"1.4","licence":"Apache-2.0","copyright":["Copyright 2019 The Tidewater authors"],"texts":["tidewater.txt"]},
                {"name":"Lantern Sans","version":"2.0","licence":"OFL-1.1","copyright":["Copyright 2021 Mira Oduya"],"texts":[]}]}""",
            "licences/tidewater.txt" to "Terms of Tidewater\n\nWhoever has a copy may use it, change it\nand pass it on, as long as this text\ngoes with it.\n\n  1. It comes as it is.\n  2. Nobody answers for what it does.\n",
        )
    }
}

/** One of each in-memory part, and the [AppPlatform] made of them. */
class InMemoryParts(
    val clock: VirtualClock = VirtualClock(),
    val files: FileStore = InMemoryFileStore(),
    val network: InMemoryNetwork = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))),
    val keys: SoftwareDeviceKeys = SoftwareDeviceKeys(),
    val blobs: InMemoryBlobs = InMemoryBlobs(),
    val localFiles: InMemoryLocalFiles = InMemoryLocalFiles(),
    val identity: AppIdentity = AppIdentity(nebrio.model.common.AppMark("app-5d2e9a41c70b33e8"), "attic-ladder.7", "Test phone", "Larkspur L2",
        nebrio.model.connection.Platform.Android, "1.0.0", 1_000_000),
    val device: InMemoryDevice = InMemoryDevice(),
    val clipboard: InMemoryClipboard = InMemoryClipboard(),
    val outside: InMemoryOutside = InMemoryOutside(blobs),
    val camera: InMemoryCamera = InMemoryCamera(if (device.desktop) CameraState.None else CameraState.Unasked),
    val notifications: InMemoryNotifications = InMemoryNotifications(),
    val installer: InMemoryInstaller = InMemoryInstaller(blobs),
    val photos: InMemoryPhotos = InMemoryPhotos(),
    val resolver: NameResolver = SystemResolver,
    /** The system's saved state. */
    val savedState: InMemorySavedState = InMemorySavedState(),
    /** The owner's own hand, the microphone and the phone's listener: none of them there until a test says so. */
    val owner: InMemoryOwnerHand = InMemoryOwnerHand(),
    val microphone: InMemoryMicrophone = InMemoryMicrophone(),
    val listener: InMemoryPhoneListener = InMemoryPhoneListener(),
    val notices: InMemoryNotices = InMemoryNotices(),
) {
    val platform: AppPlatform = AppPlatform(clock, network, keys, files, blobs, localFiles, identity, device, clipboard, outside, camera,
        notifications, installer, photos, resolver, savedState, owner, microphone, listener, notices)
}
