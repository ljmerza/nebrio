package nebrio.phone

import android.content.Context
import android.content.res.AssetManager
import android.graphics.Typeface
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import atlas.AtlasFonts
import atlas.BackDispatcher
import atlas.FontFiles
import atlas.HapticKind
import atlas.Haptics
import atlas.MotionPolicy

/**
 * The app's own fonts, the same files as the desktop's: the look's folder is packed as the app's assets
 * (`atlas/fonts/`), so there is one copy. The variable fonts get their weight axis set (Android 8+, always so here).
 */
class AndroidFonts(assets: AssetManager) : AtlasFonts {
    private val families = FontFiles.families { f ->
        if (f.variable) Font(FontFiles.Folder + f.file, assets, f.weight, variationSettings = FontVariation.Settings(FontVariation.weight(f.weight.weight)))
        else Font(FontFiles.Folder + f.file, assets, f.weight)
    }
    override val mono: FontFamily = families.mono
    override val jakarta: FontFamily = families.jakarta
    override val atkinson: FontFamily = families.atkinson
    override val noto: FontFamily = families.noto

    companion object {
        /** The terminal's faces, plain and bold, for the View that draws it: the look's font of code, as the screens draw code. */
        fun monoFaces(assets: AssetManager): Pair<Typeface, Typeface> = try {
            val (plain, bold) = FontFiles.mono.map { Typeface.createFromAsset(assets, FontFiles.Folder + it.file) }
            plain to bold
        } catch (_: Exception) { Typeface.MONOSPACE to Typeface.create(Typeface.MONOSPACE, Typeface.BOLD) }
    }
}

/**
 * What the system says about motion, in Compose state so the look's clock reacts at once: less motion when
 * the person switched animations off (Settings → Accessibility → Remove animations, which sets the animator scale to 0),
 * its marks standing still while the battery is low or the phone saves it, nothing drawn while the app can't be seen.
 * The battery is followed as long as the app's screen is there ([follow]); it may run low under the person's eyes.
 */
class PhoneMotion : MotionPolicy {
    override var lessMotion by mutableStateOf(false)
    override var batteryNearEmpty by mutableStateOf(false)
    override var visible by mutableStateOf(true)

    fun read(context: Context) {
        lessMotion = animationsOff(context)
        val saving = context.getSystemService(android.os.PowerManager::class.java)?.isPowerSaveMode == true
        batteryNearEmpty = saving || low(context)
    }

    private val battery = object : android.content.BroadcastReceiver() {
        override fun onReceive(c: Context, i: android.content.Intent) = read(c)
    }
    private var following = false

    fun follow(context: Context) {
        if (following) return
        following = true
        val changes = android.content.IntentFilter().apply {
            addAction(android.content.Intent.ACTION_BATTERY_LOW); addAction(android.content.Intent.ACTION_BATTERY_OKAY)
            addAction(android.content.Intent.ACTION_POWER_CONNECTED); addAction(android.content.Intent.ACTION_POWER_DISCONNECTED)
            addAction(android.os.PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
        }
        androidx.core.content.ContextCompat.registerReceiver(context, battery, changes, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    fun unfollow(context: Context) {
        if (!following) return
        following = false
        context.unregisterReceiver(battery)
    }

    companion object {
        /** Android's own word for a low battery (its last one stays readable), and not while it charges. */
        private fun low(context: Context): Boolean {
            val now = context.registerReceiver(null, android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED)) ?: return false
            return now.getBooleanExtra(android.os.BatteryManager.EXTRA_BATTERY_LOW, false) && now.getIntExtra(android.os.BatteryManager.EXTRA_PLUGGED, 0) == 0
        }

        fun animationsOff(context: Context): Boolean =
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f ||
                Settings.Global.getFloat(context.contentResolver, Settings.Global.TRANSITION_ANIMATION_SCALE, 1f) == 0f
    }
}

/** A small buzz for a press, as the phone's own settings allow (the view asks the system, which may say no). */
class PhoneHaptics(private val view: () -> View?) : Haptics {
    override fun perform(kind: HapticKind) {
        val v = view() ?: return
        val k = when (kind) {
            HapticKind.Press -> HapticFeedbackConstants.VIRTUAL_KEY
            HapticKind.LongPress -> HapticFeedbackConstants.LONG_PRESS
            // CONFIRM and REJECT are Android 11 (API 30)+; before, a plain press.
            HapticKind.Confirm -> if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            HapticKind.Refuse -> if (android.os.Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
        }
        v.performHapticFeedback(k)
    }
}

/** The look's Back: what registered last takes it (a sheet over a screen); [take] says whether anything did. */
class PhoneBack : BackDispatcher {
    private val stack = ArrayList<() -> Unit>()

    override fun register(onBack: () -> Unit): AutoCloseable {
        synchronized(stack) { stack += onBack }
        return AutoCloseable { synchronized(stack) { stack.remove(onBack) } }
    }

    fun take(): Boolean {
        val top = synchronized(stack) { stack.lastOrNull() } ?: return false
        top()
        return true
    }
}
