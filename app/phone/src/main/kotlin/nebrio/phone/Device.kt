package nebrio.phone

import android.Manifest
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.ContextCompat
import java.security.SecureRandom
import java.time.ZoneId
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.home.WordsPairing
import nebrio.model.common.AppMark
import nebrio.model.connection.Platform
import nebrio.platform.AppIdentity
import nebrio.platform.Camera
import nebrio.platform.CameraState
import nebrio.platform.Clipboard
import nebrio.platform.Device
import nebrio.platform.FileStore
import nebrio.platform.Notifications
import nebrio.platform.SystemHold
import nebrio.screens.apps.Kept

/**
 * What this installation says about itself when pairing: a mark made once and kept in the phone's own folder,
 * the one key's alias, the phone's name as the person set it (Settings → About phone; else its maker and model), and the
 * app's version as the package says.
 */
object Identity {
    const val KeyAlias = KeystoreAccess.AliasPrefix + "device"

    fun of(context: Context, own: FileStore, random: SecureRandom = SecureRandom()): AppIdentity {
        val id = Kept.appMark(own, random::nextBytes)
        val info = try { context.packageManager.getPackageInfo(context.packageName, 0) } catch (_: Exception) { null }
        val model = listOf(Build.MANUFACTURER, Build.MODEL).filter { !it.isNullOrBlank() }.joinToString(" ").ifBlank { "Android phone" }
        return AppIdentity(
            appMark = AppMark(id),
            keyAlias = KeyAlias,
            deviceName = deviceName(context) ?: model,
            deviceModel = "$model (Android ${Build.VERSION.RELEASE})",
            platform = Platform.Android,
            appVersion = info?.versionName ?: "",
            versionCode = info?.longVersionCode ?: 0L,
            trial = context.packageName.endsWith(".trial"),
        )
    }

    /** The longest device's name the server and the other devices read (PROTOCOL's readers refuse a longer one). */
    private const val NameLongest = 80

    /** The name the person gave the phone (Android 7.1+ `Settings.Global.DEVICE_NAME`), if any. */
    fun deviceName(context: Context): String? = try {
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.trim()?.takeIf { it.isNotEmpty() }?.take(NameLongest)
    } catch (_: Exception) { null }
}

/**
 * The phone as the core sees it: not a desktop; its time zone as it is now; locked or not (the keyguard
 * showing, CS-34, told by the screen going off and the person getting past the lock); the app in front or not (an
 * activity of its own started); free room where its files are; and what is its own (CS-30).
 */
class PhoneDevice(private val context: Context, private val folders: PhoneFolders) : Device {
    private val keyguard = context.getSystemService(KeyguardManager::class.java)
    private val lockedFlow = MutableStateFlow(readLocked())
    private val onScreenFlow = MutableStateFlow(false)
    private var started = 0

    override val desktop: Boolean get() = false
    override val zone: ZoneId get() = ZoneId.systemDefault()
    override val locked: StateFlow<Boolean> get() = lockedFlow
    override val onScreen: StateFlow<Boolean> get() = onScreenFlow
    override fun freeBytes(): Long = try { StatFs(folders.root.path).availableBytes } catch (_: Exception) { 0L }

    /**
     * True for what is this app's own or not a stranger's to give (CS-30): a plain path or `file:` address (no app may
     * hand those over since Android 7), anything not a `content:` address, the app's own provider, and any provider
     * belonging to this app.
     */
    override fun ownFile(uri: String): Boolean {
        val u = try { Uri.parse(uri) } catch (_: Exception) { return true }
        if (u.scheme != "content") return true
        val authority = u.authority?.takeIf { it.isNotEmpty() } ?: return true
        if (authority == PhoneOutside.authority(context)) return true
        if (ownAuthorities().any { it == authority }) return true
        val owner = try { context.packageManager.resolveContentProvider(authority, 0)?.packageName } catch (_: Exception) { null }
        return owner == context.packageName
    }

    /** Every authority of every provider this app has (its own, and any a library brought in). */
    private fun ownAuthorities(): List<String> = try {
        context.packageManager.getPackageInfo(context.packageName, android.content.pm.PackageManager.GET_PROVIDERS).providers
            ?.flatMap { it.authority?.split(';') ?: emptyList() } ?: emptyList()
    } catch (_: Exception) { emptyList() }

    /** The screen or the person has come back or gone: what was known may be old. */
    fun recheckLock() { lockedFlow.value = readLocked() }

    private fun readLocked(): Boolean = try { keyguard.isKeyguardLocked } catch (_: Exception) { true }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.action) {
                Intent.ACTION_SCREEN_OFF -> { recheckLock(); recheckSoon() }
                else -> recheckLock()
            }
        }
    }

    /** The lock may follow the screen going off by a few seconds (the phone's lock-after setting): looked at again then. */
    private fun recheckSoon() {
        android.os.Handler(context.mainLooper).postDelayed({ recheckLock() }, LockFollowsMillis)
    }

    private companion object {
        /** Android locks 5 seconds after the screen went off unless the person chose otherwise; half a second more for it to be done. */
        const val LockFollowsMillis = 5_500L
    }

    /** Follows the lock (once, when the app starts). */
    fun start() {
        val f = IntentFilter().apply { addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_USER_PRESENT) }
        ContextCompat.registerReceiver(context, screen, f, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    /** One of the app's screens started or stopped ([PhoneProcess] counts them). */
    @Synchronized fun activityStarted() { started++; recheckLock(); onScreenFlow.value = true }
    @Synchronized fun activityStopped() { started = (started - 1).coerceAtLeast(0); onScreenFlow.value = started > 0 }
}

/**
 * The system's clipboard: read only when the person pressed Paste. What may be a secret (a pairing link, a
 * key, a sign-in code, anything copied from a terminal) is marked sensitive, so Android 13+ doesn't show it in its
 * "copied" preview and keyboards don't offer it.
 */
class PhoneClipboard(private val context: Context) : Clipboard {
    private val cm get() = context.getSystemService(ClipboardManager::class.java)

    override fun copy(text: String) = copy(text, looksSecret(text))

    fun copy(text: String, sensitive: Boolean) {
        val clip = ClipData.newPlainText(WordsPairing.title, text)
        if (sensitive) clip.description.extras = PersistableBundle().apply { putBoolean(ExtraIsSensitive, true) }
        try { cm.setPrimaryClip(clip) } catch (_: Exception) { /* another app holds it: nothing copied */ }
    }

    override fun text(): String? = try { cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString() } catch (_: Exception) { null }

    companion object {
        /** `ClipDescription.EXTRA_IS_SENSITIVE` (Android 13, API 33; read by 13+, ignored before). */
        const val ExtraIsSensitive = "android.content.extra.IS_SENSITIVE"

        /** The frame of a private key in a file (RFC 7468), whatever its kind. */
        private const val KeyFrame = "PRIVATE KEY-----"

        /** A value given to a name that says it is secret, as a settings file, a command or a header has it. */
        private val NamedSecret = Regex("(pass(word|phrase|wd)?|secret|token|api[_-]?key|authorization)[\"']?\\s*[:=]\\s*\\S", RegexOption.IGNORE_CASE)

        /** Letters as keys are written in: hex, Base64 in both its forms, and the points between a token's parts. */
        private val Written = Regex("[A-Za-z0-9+/_=.-]+")

        /** The shortest a key is: 128 bits, which take 22 letters of Base64. */
        private const val ShortestKey = 22

        /**
         * Does [text] look like a secret? A needless yes puts dots into Android's preview; a wrong no puts a key on the
         * screen. So letters and digits in a row longer than anybody would type are one, except where they are plainly
         * a path or an address.
         */
        fun looksSecret(text: String): Boolean = nebrio.connection.PairingLinks.holdsLink(text) || text.trimStart().startsWith("nebrio://") ||
            KeyFrame in text || NamedSecret.containsMatchIn(text) ||
            Written.findAll(text).map { it.value }.any { run -> run.length >= ShortestKey && run.any(Char::isDigit) && run.any(Char::isLetter) && !run.startsWith("/") && "//" !in run }
    }
}

/**
 * The camera, for the pairing code and for taking a photo: none when the phone has none; asked for only when
 * the person presses Scan, once (Android itself stops asking after the second no).
 */
class PhoneCamera(private val context: Context, bridge: ActivityBridge, own: FileStore) : Camera {
    private val permission = Permission(context, bridge, own, Manifest.permission.CAMERA, "camera.json")
    private val flow = MutableStateFlow(read())
    override val state: StateFlow<CameraState> get() = flow

    override suspend fun ask(): CameraState {
        if (flow.value == CameraState.None) return CameraState.None
        val yes = permission.ask()
        recheck()
        return if (yes) CameraState.Granted else CameraState.Refused
    }

    fun recheck() { flow.value = read() }

    private fun read(): CameraState = when {
        !context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) -> CameraState.None
        permission.given -> CameraState.Granted
        permission.refused -> CameraState.Refused
        else -> CameraState.Unasked
    }
}

/**
 * Notifications' permission and what the system holds back. Android 13+ asks at run time:
 * once, after the first pairing, when the core says to ([needAsking]). [holds] says, as soon as the app is next in
 * front, whether its notifications (or its questions' channel) are switched off, and whether Android will cut the
 * background connection to save battery.
 */
class PhoneNotificationsPart(private val context: Context, private val bridge: ActivityBridge, own: FileStore, private val staying: () -> Boolean) : Notifications {
    private val permission = Permission(context, bridge, own, Manifest.permission.POST_NOTIFICATIONS, "notifications.json")
    private val holdsFlow = MutableStateFlow(readHolds())

    // Android 13 (API 33)+ asks for notifications at run time; Android 10–12 have them on without asking.
    override val needAsking: Boolean
        get() = !granted() && !permission.refused

    override suspend fun ask(): Boolean {
        if (granted()) return true
        return permission.ask().also { recheck() }
    }

    override val trayAvailable: Boolean get() = false
    override val holds: StateFlow<Set<SystemHold>> get() = holdsFlow

    override fun openMend(hold: SystemHold) {
        val i = when (hold) {
            SystemHold.NotificationsHeld -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            // The app's own battery page, where "Unrestricted" is; the list of all apps where a phone has no such page.
            SystemHold.BatterySaving -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
        }
        if (!bridge.start(i)) try { context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
    }

    /** Read and set as one step: a recheck from another thread that read earlier can't overwrite a later one. */
    fun recheck() { synchronized(holdsFlow) { holdsFlow.value = readHolds() } }

    /** Android 13 (API 33)+: POST_NOTIFICATIONS granted; before 13 there is no such permission. */
    private fun granted(): Boolean = Build.VERSION.SDK_INT < 33 || permission.given

    private fun readHolds(): Set<SystemHold> {
        val out = HashSet<SystemHold>()
        val nm = context.getSystemService(NotificationManager::class.java)
        val asks = nm.getNotificationChannel(Notifier.ChannelAsks)
        if (!nm.areNotificationsEnabled() || !granted() || (asks != null && asks.importance == NotificationManager.IMPORTANCE_NONE))
            out += SystemHold.NotificationsHeld
        if (staying()) {
            val pm = context.getSystemService(PowerManager::class.java)
            val am = context.getSystemService(ActivityManager::class.java)
            if (!pm.isIgnoringBatteryOptimizations(context.packageName) || am.isBackgroundRestricted) out += SystemHold.BatterySaving
        }
        return out
    }
}
