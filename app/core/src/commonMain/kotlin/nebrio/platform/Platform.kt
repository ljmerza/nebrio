/**
 * Everything a platform (Android, the desktop) must supply, all in this one file, each a small interface with a plain
 * in-memory version in `InMemory.kt` (the JVM versions that need nothing from Android are in `Directory.kt`).
 * [AppPlatform] bundles them; `nebrio.app.App` is made from it alone.
 *
 * **Kept out of backups (CS-36).** Everything the app keeps goes through [FileStore], [Blobs] and
 * [DeviceKeys], and none of it may ever leave the device in a cloud backup or a device-to-device transfer: on Android
 * the manifest says `android:allowBackup="false"`, and `dataExtractionRules` (Android 12+) and `fullBackupContent`
 * (Android 10–11) exclude every domain (`root`, `file`, `database`, `sharedpref`, `external`); the files live in
 * `noBackupFilesDir`; the key lives in AndroidKeyStore, which is never backed up. The desktop keeps its
 * folder out of anything it syncs and its key in the keychain. [KeptOutOfBackups] names what is written.
 */
package nebrio.platform

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.common.AppMark
import nebrio.model.common.LocalAt
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Platform as DevicePlatform
import java.security.PrivateKey
import java.security.PublicKey
import java.io.InputStream
import java.net.InetAddress
import java.net.UnknownHostException
import java.security.MessageDigest
import java.time.ZoneId
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.stateIn
import nebrio.model.files.Download
import nebrio.talk.LocalFileRef

// ---------------------------------------------------------------------------------------------------------------------
// The clock

/**
 * The device's clock and every wait. All waiting in this piece goes through [delayUntil], so a test's virtual clock
 * decides when a timeout, a retry or a tick happens. Waits are by absolute time, so a test that sees "next try at T" and
 * moves the clock to T can't miss the wait, however the threads interleave.
 */
interface Clock {
    /** Milliseconds since 1970 on this device. */
    fun now(): LocalAt

    /** Suspends until [now] ≥ [at]; returns at once if it already is. Cancellable. */
    suspend fun delayUntil(at: LocalAt)
}

suspend fun Clock.delayFor(millis: Long) = delayUntil(now() + millis)

/** The real clock. */
object SystemClock : Clock {
    override fun now(): LocalAt = System.currentTimeMillis()
    override suspend fun delayUntil(at: LocalAt) {
        while (true) {
            val left = at - now()
            if (left <= 0) return
            delay(left)
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The network, as the platform sees it (handed in: gone, back, another one, asleep)

/**
 * What the platform knows about the network now. Android's ConnectivityManager or the desktop's interfaces fill it in;
 * this piece never looks for itself.
 */
data class NetworkState(
    val kind: NetworkSeen.Kind,
    val vpn: Boolean = false,
    /** The phone is itself the hotspot: its clients may be tried (CS-9). */
    val phoneIsHotspot: Boolean = false,
    /** Addresses of the hotspot's clients (only meaningful when [phoneIsHotspot]). */
    val hotspotClients: List<String> = emptyList(),
    /** Where this device stands in its networks, as "192.168.44.9/24". Whoever lies within one of these is a neighbour. */
    val ownSubnets: List<String> = emptyList(),
    /** Doze / the desktop asleep: retries wait until awake. */
    val asleep: Boolean = false,
    /** Battery saver: a server whose versions are too far apart stops being retried (DECISIONS #28). */
    val batterySaver: Boolean = false,
    /** Changes whenever the platform reports a different network, so "another one" is seen even if the kind is the same. */
    val generation: Long = 0,
) {
    val none: Boolean get() = kind == NetworkSeen.Kind.None
    fun seen(): NetworkSeen = NetworkSeen(kind, vpn, phoneIsHotspot)
}

interface NetworkMonitor {
    val state: StateFlow<NetworkState>
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys and certificates

/**
 * The installation's one device key (CS-6): made in the protected store (AndroidKeyStore, the OS keychain), never
 * exported. [PrivateKey] here is a handle the TLS stack and [java.security.Signature] can use; on Android its bytes can't
 * be read. One key serves every pairing and goes when the last one does.
 */
interface DeviceKeys {
    /** The key under [alias], made (EC P-256) if there is none. */
    suspend fun keyPair(alias: String): DeviceKey

    /** The key under [alias], or null when it is gone (then pairing again is needed). */
    suspend fun existing(alias: String): DeviceKey?

    suspend fun delete(alias: String)

    /**
     * The keychain as the platform sees it now (the desktop's keychain unlocked or locked; a phone's protected
     * store): why it gives nothing, null: it gives what it holds. When it becomes null, whatever waits for it goes on by itself: a
     * pairing that got no key, a server that couldn't read it. A platform that can't tell leaves the
     * default, always null; the app then goes on when the person tries again, opens the app or unlocks the device.
     */
    val keychain: StateFlow<nebrio.model.connection.KeychainTrouble?> get() = KeychainCantTell

    /** The key lies in a file only the owner can read, since this computer has no keychain: the person is told. */
    val inFile: Boolean get() = false
}

/** What a platform that can't tell the keychain's state says: nothing is wrong with it. */
val KeychainCantTell: StateFlow<nebrio.model.connection.KeychainTrouble?> = MutableStateFlow(null)

class DeviceKey(val alias: String, val publicKey: PublicKey, val privateKey: PrivateKey)

/**
 * The keychain (or a phone's protected store) said no: [trouble] says how. A platform throws this from any
 * call of [DeviceKeys]; the app is ready for it everywhere it asks, and for any other exception, which
 * it takes as [nebrio.model.connection.KeychainTrouble.Refused], and for no answer at all, which it takes as
 * [nebrio.model.connection.KeychainTrouble.Silent] after `Timings.keychainMillis`. None of these is ever a reason to
 * discard a key, or to keep one anywhere else.
 */
open class KeychainException(val trouble: nebrio.model.connection.KeychainTrouble, message: String = "keychain " + trouble.name.lowercase()) : Exception(message)

/** The keychain didn't answer (locked). Never a reason to discard a key. */
class KeychainLockedException : KeychainException(nebrio.model.connection.KeychainTrouble.Locked, "keychain locked")

// ---------------------------------------------------------------------------------------------------------------------
// Files

/**
 * The app's private files (in Android's `noBackupFilesDir`; kept out of every backup and transfer, CS-36): whole files only, each replaced atomically (written beside, then renamed over), so a reader
 * sees the old file or the new one and never half (STORAGE.md §1). Names are flat (`outbox-<key>.json`).
 */
interface FileStore {
    fun read(name: String): ByteArray?

    /** Replaces [name] whole, atomically. */
    fun write(name: String, bytes: ByteArray)

    fun delete(name: String)

    /** Moves a damaged file aside as `<name>.damaged-<at>` (STORAGE.md §1). */
    fun setAside(name: String, at: LocalAt)

    fun list(): List<String>
}

// ---------------------------------------------------------------------------------------------------------------------
// This app

/** What the app says about itself when pairing and connecting. */
data class AppIdentity(
    val appMark: AppMark,
    /** Alias of the installation's one key in the protected store (`Installation.keyAlias`). */
    val keyAlias: String,
    /** What the device calls itself; cleaned and cut to 80 characters before it is sent. */
    val deviceName: String,
    val deviceModel: String,
    val platform: DevicePlatform,
    val appVersion: String,
    val versionCode: Long,
    /** The build to try, which Android holds for another app than the released one: a server's offer is for one of the two. */
    val trial: Boolean = false,
)

// ---------------------------------------------------------------------------------------------------------------------
// Names

/** Looks a host name up. The platform's resolver in the app; a map in tests. */
fun interface NameResolver {
    @Throws(UnknownHostException::class)
    fun lookup(host: String): List<InetAddress>
}

object SystemResolver : NameResolver {
    override fun lookup(host: String): List<InetAddress> = InetAddress.getAllByName(host).toList()
}

// ---------------------------------------------------------------------------------------------------------------------
// Local copies of attachments

/** The app's local copies of attachments (photos reduced, files copied in): read by offset for uploads that resume. */
interface LocalFiles {
    fun length(ref: String): Long?
    fun read(ref: String, offset: Long, max: Int): ByteArray
}

// ---------------------------------------------------------------------------------------------------------------------
// Bytes beside the small files

/**
 * Bytes the app keeps beside its small JSON files: partial downloads, the app file, pictures being viewed, the debug log.
 * Names are flat. Nothing here goes into a backup (CS-36).
 */
interface Blobs {
    fun size(name: String): Long?
    fun append(name: String, bytes: ByteArray, off: Int = 0, len: Int = bytes.size)
    fun write(name: String, bytes: ByteArray)
    fun read(name: String): ByteArray?
    fun open(name: String): InputStream?
    fun delete(name: String)
    fun list(): List<String>
}

/** SHA-256 of a blob, lower-case hex; null when it isn't there. */
fun Blobs.sha256(name: String): String? {
    val input = open(name) ?: return null
    val md = MessageDigest.getInstance("SHA-256")
    input.use { s ->
        val buf = ByteArray(64 * 1024)
        while (true) { val n = s.read(buf); if (n < 0) break; md.update(buf, 0, n) }
    }
    return md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
}

// ---------------------------------------------------------------------------------------------------------------------
// The device, its screen and what it hands to others

/** The camera, for scanning a pairing code. */
enum class CameraState {
    /** No camera on this device (or the desktop): pasting is the obvious thing. */
    None,
    /** A camera, not yet asked for: asked only when the person chooses to scan. */
    Unasked,
    Granted,
    /** The person refused: acknowledged once, pasting offered, no nagging. */
    Refused,
}

/** What kind of device this is and the state it is in. */
interface Device {
    /** The desktop app: no camera, no phone notifications, no app update, a field for the pairing link, tray alerts. */
    val desktop: Boolean
    /** The device's time zone, for clock times and days. */
    val zone: ZoneId
    /** The phone is locked: notifications show only that something wants the person, and nothing is answered (CS-34). */
    val locked: StateFlow<Boolean>
    /** The app (or the desktop's window) is in front: banners take the place of notifications. */
    val onScreen: StateFlow<Boolean>
    /** Space free for the app's own files, in bytes. */
    fun freeBytes(): Long
    /** True when [uri] points into this app's own storage, or is a plain file path: such shares are refused (CS-30). */
    fun ownFile(uri: String): Boolean

    /**
     * The desktop can start the app when the computer starts (a launcher: a login item, an autostart entry).
     * Only then does the app's settings page offer it. A phone, or a desktop that can't, leaves the default, false.
     */
    val canStartWithComputer: Boolean get() = false
    /** Whether the app starts with the computer now, as the system has it. */
    val startsWithComputer: Boolean get() = false
    /** Asks the system to start the app with the computer, or not; false when it didn't take the change. */
    fun startWithComputer(on: Boolean): Boolean = false
}

interface Clipboard {
    /** Copying, whatever it is: a path, a command, an answer, the connection log. */
    fun copy(text: String)
    /** The clipboard's text, read only when the person pressed Paste. */
    fun text(): String?
}

/** A server's page that stands in the person's browser. It closes with its connection and with the app, after three hours, or by [close]. */
interface PageInBrowser {
    enum class State { Opening, Open, Closed, CantOpen }
    val state: StateFlow<State>
    fun close()
}

/** What the app hands to the system. */
interface Outside {
    /** Opens a web address in the browser, only after the person saw the whole address (VS-28). */
    fun openWeb(url: String)
    /** Whether [showSignInPage] can: false (the default) means the address is copied and pasted by hand. */
    val catchesSignIn: Boolean get() = false
    /**
     * Opens a tool server's sign-in page in the app's own viewer and, when the page sends the viewer to an
     * address beginning with [catchPrefix] (and to no other), doesn't load it but hands it to [caught]; true from [caught]
     * closes the viewer. The address is neither logged nor kept.
     */
    fun showSignInPage(url: String, catchPrefix: String, caught: (String) -> Boolean) = openWeb(url)
    /** Opens a link the server made (`web.open`) in the app's own viewer (VS-29, CS-37); on a computer in its browser, through a door of the app's. */
    fun openInApp(url: String)
    /** The same on a platform that shows such a page in the browser and can close it there again; null: it has a viewer of its own. */
    fun openInBrowser(url: String): PageInBrowser? = null
    /** An address the person tapped in such a page and saw whole: a web address, or one of [nebrio.manage.WebRules.otherApps]. False: nothing takes it. */
    fun openFromPage(url: String): Boolean { openWeb(url); return true }
    /** Hands a downloaded file to the system: share, save or open in another app. False = nothing could take it. */
    fun hand(blob: String, name: String, mime: String?, purpose: Download.Purpose): Boolean
    /**
     * The same, for a platform that waits for the person (a computer's "Save as" asks where): it suspends until
     * the file was taken or not, without holding a thread. The app calls this one; the default calls [hand].
     */
    suspend fun handOver(blob: String, name: String, mime: String?, purpose: Download.Purpose): Boolean = hand(blob, name, mime, purpose)
    /** Opens the folder holding a file (the desktop). */
    fun openFolderOf(blob: String)
}

interface Camera {
    val state: StateFlow<CameraState>
    /** Asks for the camera (only after the person pressed Scan); the answer. */
    suspend fun ask(): CameraState
}

/** Notifications and the desktop's tray. */
interface Notifications {
    /** Android 13+: notification permission is asked at run time, once, after the first pairing. */
    val needAsking: Boolean
    suspend fun ask(): Boolean
    /** The desktop: a tray to raise alerts from. Without one, settings say so and the window title carries counts. */
    val trayAvailable: Boolean
    /**
     * What the system is doing to the app now, as the platform knows it: holding its
     * notifications back (switched off for the app, or for its channel), or about to cut its connection to save battery
     * (Android's battery optimisation for the app, while it stays connected in the background). It changes as soon as the
     * person mends it in the system, so the warning goes promptly. A platform that can't tell leaves it empty.
     */
    val holds: StateFlow<Set<SystemHold>> get() = NoSystemHolds
    /** Opens the place in the system where [hold] is mended (the app's notification settings, its battery page). */
    fun openMend(hold: SystemHold) {}
    /**
     * The system refused notifications for good (Android: asked twice and refused, so it
     * won't ask again). The app then never asks: Home's and the settings' hold say to turn them on in the system's
     * settings, and the pairing's question leads there. A platform that can't tell leaves the default, false.
     */
    val refusedForGood: StateFlow<Boolean> get() = NeverRefusedForGood
}

/**
 * What the system holds back now, as Home and the settings show it: [Notifications.holds], with notifications
 * refused for good ([Notifications.refusedForGood]) counted as held back, since only the system's settings can turn them
 * on again. One place, so the two pages can't disagree.
 */
fun Notifications.heldBack(scope: kotlinx.coroutines.CoroutineScope): StateFlow<Set<SystemHold>> =
    kotlinx.coroutines.flow.combine(holds, refusedForGood) { h, r -> if (r) h + SystemHold.NotificationsHeld else h }
        .stateIn(scope, kotlinx.coroutines.flow.SharingStarted.Eagerly,
            if (refusedForGood.value) holds.value + SystemHold.NotificationsHeld else holds.value)

/** What a platform that can't tell says: notifications were never refused for good. */
val NeverRefusedForGood: StateFlow<Boolean> = kotlinx.coroutines.flow.MutableStateFlow(false)

/** Something the system does to the app that the person can mend there. */
enum class SystemHold {
    /** The app's notifications are switched off, or held back, in the system. */
    NotificationsHeld,
    /** The system will cut the background connection to save battery. */
    BatterySaving,
}

/** Nothing held: what a platform that can't tell says. */
val NoSystemHolds: StateFlow<Set<SystemHold>> = kotlinx.coroutines.flow.MutableStateFlow(emptySet())

/** This app as installed, by its application id; its version is [AppIdentity]'s. */
data class InstalledApp(val applicationId: String, val versionCode: Long, val versionName: String)

/** How Android's installer ended (PackageInstaller's EXTRA_STATUS, sorted). */
sealed interface InstallEnd {
    data object Installed : InstallEnd
    /** The person said no to Android's question. */
    data object Declined : InstallEnd
    data class Failed(val why: Why, val androidStatus: Int?) : InstallEnd {
        enum class Why { OtherSigner, NoRoom, Forbidden, NotAnApp, Other }
    }
}

/** Installing the app's own update (Android only; the desktop says what to do instead). */
interface Installer {
    /** This app's application id. */
    val applicationId: String
    /** Whether Android lets this app install apps. */
    fun canInstallApps(): Boolean
    /** Opens Android's page where the person allows it. */
    fun openPermissionPage()
    /** Reads an app file's application id and version code; null when it isn't an app Android can read. */
    fun inspect(blob: String): InstalledApp?
    /** Hands the file to Android's installer and waits for how it ended; Android asks every time (CS-50). */
    suspend fun install(blob: String): InstallEnd
    /**
     * Android's question about the install is waiting for the app to be in front (from
     * Android 10 on it can't be shown from the background); the platform shows it when the app next is. The update's
     * page says so. A platform that can't tell leaves the default, false.
     */
    val waitingForFront: StateFlow<Boolean> get() = NotWaitingForFront
}

/** What a platform that can't tell says: nothing waits for the app to be in front. */
val NotWaitingForFront: StateFlow<Boolean> = kotlinx.coroutines.flow.MutableStateFlow(false)

/** Pictures and files the person picks or shares, made ready to send. */
interface Photos {
    /** A photograph reduced to 2,576 pixels on its long side, anything else as it is; null when unreadable. */
    suspend fun prepare(file: LocalFileRef): LocalFileRef?

    /**
     * Whether a file the person picked or shared can still be read: a draft kept across the system ending the
     * app brings back only what is still there (Android's grant to read a shared file may have gone with the process).
     * A platform that can't tell leaves the default: everything is taken as still there.
     */
    fun remains(file: LocalFileRef): Boolean = true
}

// ---------------------------------------------------------------------------------------------------------------------
// Saved state

/**
 * For what was half done when the system took the app's memory back: the message boxes, the new-session sheet, the
 * share sheet, each with its files. Android has a place for that, the saved instance state, and returns it with the
 * app's task. It isn't meant to outlive a restart of the phone or the person closing the app.
 *
 * It works by handing over. At each change the app gives [keep] the whole; the platform remembers the last one until
 * Android asks (`onSaveInstanceState`). In the next process [restored] has it, on Android with the activity's bundle
 * and so perhaps a moment after the app is made.
 *
 * These are private words: no backup and no transfer has them (CS-36), and a platform writes them to no other place.
 * One that has no such state does nothing, and nothing is remembered.
 */
interface SavedState {
    /** What the app kept before its process was ended, once the platform has it; null when there is none. */
    val restored: StateFlow<ByteArray?> get() = NothingSaved
    /** The app's saved state now, whole, in place of what was kept before. */
    fun keep(bytes: ByteArray) {}
}

/** What a platform without saved state says: nothing was kept. */
val NothingSaved: StateFlow<ByteArray?> = kotlinx.coroutines.flow.MutableStateFlow(null)

/** A platform without saved state: nothing kept, nothing restored. */
object NoSavedState : SavedState

// ---------------------------------------------------------------------------------------------------------------------
// The owner's own hand, and listening

/**
 * How this device makes sure of the owner before what a stolen phone mustn't do: changing accounts,
 * pushing, a standing yes. There are two ways and no "none": a platform with a fingerprint (or its screen lock) says
 * [nebrio.model.device.OwnerAskedBy.Fingerprint] and shows the system's own question in [sure]; every other leaves the
 * default, and the app asks in words ([nebrio.window.OwnerMind]).
 */
interface OwnerHand {
    val how: nebrio.model.device.OwnerAskedBy get() = nebrio.model.device.OwnerAskedBy.Words
    /** Shows the system's own question with [title]. [Answer.CantAsk]: it can't just now; the app then asks in words. */
    suspend fun sure(title: String): Answer = Answer.CantAsk
    enum class Answer { Yes, No, CantAsk }
}

/** A platform that has no finger to ask for: in words. */
object AsksInWords : OwnerHand

/** 16-bit little-endian samples, one channel, 16,000 a second, as the microphone gives them; never written anywhere. */
interface Microphone {
    enum class State { None, Unasked, Granted, Refused }
    val state: StateFlow<State> get() = NoMicrophone
    /** Asks for it, only after the person pressed the button for speaking. */
    suspend fun ask(): State = State.None
    /** Begins to listen: pieces of about a tenth of a second come to [heard] until [Listening.stop]. null: it couldn't begin. */
    fun listen(heard: (ByteArray) -> Unit, ended: () -> Unit): Listening? = null
    interface Listening { fun stop() }
}
private val NoMicrophone: StateFlow<Microphone.State> = MutableStateFlow(Microphone.State.None)
/** A device without a microphone the app can use. */
object NoMicrophones : Microphone

/**
 * The phone's own listener (Android's speech recogniser), with and without the internet. It hears for itself; where
 * it can be given sound ([takesSound]), a take handed over from a server begins with what hadn't become words yet.
 */
interface PhoneListener {
    enum class Can { Yes, No, NotThisLanguage }
    /** Whether it can listen in [language] (null: the phone's own); [offline]: without the internet. */
    fun can(offline: Boolean, language: String?): Can = Can.No
    val takesSound: Boolean get() = false
    /** Begins a take; everything it says comes to [on]. [before]: sound from the take so far, only when [takesSound]. null: it couldn't begin. */
    fun listen(offline: Boolean, language: String?, before: ByteArray?, on: (Heard) -> Unit): Take? = null
    interface Take {
        /** More sound, when this take began with sound; otherwise it hears by itself. */
        fun sound(samples: ByteArray) {}
        /** No more is said: [Heard.Done] follows. */
        fun stop()
        /** Dropped: nothing follows. */
        fun drop()
    }
    sealed interface Heard {
        /** The words so far, whole. */
        data class Words(val text: String) : Heard { override fun toString() = "Words(<${text.length} chars>)" }
        data class Done(val text: String) : Heard { override fun toString() = "Done(<${text.length} chars>)" }
        data object Failed : Heard
    }
}
/** A device without a listener of its own (every desktop). */
object NoPhoneListener : PhoneListener

/**
 * What others made that is in the app, as the release lays it beside the app's files (DESIGN §11.1): `NOTICES`, the whole as one text,
 * `notices.json`, the same by its parts, and the folder `licences/` with every text. A build that was only made to be tried has none.
 */
interface NoticesFolder {
    /** One file by its path in the folder; null: there is none, or it can't be read. */
    fun read(path: String): String? = null
    /** The names of the files in `licences/`. */
    fun licences(): List<String> = emptyList()
}
object NoNotices : NoticesFolder

// ---------------------------------------------------------------------------------------------------------------------
// All of it

/**
 * Every part a platform supplies. `nebrio.app.App` is made from this alone. Reading and working ask for no fingerprint: the
 * phone's own lock is the protection (AS-18, CS-38). Only what [OwnerHand] is asked for makes sure of the owner first.
 */
class AppPlatform(
    val clock: Clock,
    val network: NetworkMonitor,
    val keys: DeviceKeys,
    val files: FileStore,
    val blobs: Blobs,
    val localFiles: LocalFiles,
    val identity: AppIdentity,
    val device: Device,
    val clipboard: Clipboard,
    val outside: Outside,
    val camera: Camera,
    val notifications: Notifications,
    val installer: Installer,
    val photos: Photos,
    val resolver: NameResolver = SystemResolver,
    /** The system's saved state, where drafts outlive the system ending the app (none by default). */
    val savedState: SavedState = NoSavedState,
    /** The owner's own hand (words by default), the microphone and the phone's own listener (none by default). */
    val owner: OwnerHand = AsksInWords,
    val microphone: Microphone = NoMicrophones,
    val listener: PhoneListener = NoPhoneListener,
    val notices: NoticesFolder = NoNotices,
) {
    val installed: InstalledApp get() = InstalledApp(installer.applicationId, identity.versionCode, identity.appVersion)
}

/**
 * What the app writes, by name, so a platform knows what it must keep out of backups and transfers (CS-36): every
 * name in [FileStore] and [Blobs] matches one of these, and every key in [DeviceKeys] is
 * the app's. A test runs a whole day through the app and checks that nothing was written outside these.
 */
object KeptOutOfBackups {
    /** Every name the app writes in its [FileStore]; a damaged file set aside keeps its name with `.damaged-<time>`. */
    val files: List<Regex> = listOf(
        nebrio.connection.FolderMark.FILE,             // the mark that the folder is this app's (connection)
        "servers\\.json",                              // the paired servers (connection)
        "connection-log\\.json",                       // the connection log (connection)
        "picture-[^/]+\\.json",                        // each server's last picture (connection)
        "outbox-[^/]+\\.json",                         // each server's outbox (sending)
        "home\\.json",                                 // Home's arrangement, seen marks, announced, put away, choices
        "home-arrivals\\.json",                        // the notifications posted, so a press after the app was ended is still the app's own
        "talk-prompts\\.json", "talk-choices-[^/]+\\.json", "talk-commands-[^/]+\\.json", "talk-chat-[^/]+\\.json",  // of the sessions
        "manage-(appupdate|viewer|debuglog|crashes|downloads|choices)\\.json",                     // the person's own choices, and what came of downloads
    ).map { Regex("$it(\\.damaged-\\d+)?") }
    /** Every name the app writes in its [Blobs]. */
    val blobs: List<Regex> = listOf("dl-[0-9a-f]+", "app-\\d+\\.apk", "view-[0-9a-f]+", "debug-log\\.txt").map(::Regex)
    fun file(name: String): Boolean = files.any { it.matches(name) }
    fun blob(name: String): Boolean = blobs.any { it.matches(name) }
}
