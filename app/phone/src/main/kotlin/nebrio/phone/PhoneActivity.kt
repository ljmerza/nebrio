package nebrio.phone

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.MotionEvent
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import atlas.AtlasPlatform
import atlas.Pointing
import kotlinx.coroutines.launch
import nebrio.home.SharedFile
import nebrio.screens.Room
import nebrio.screens.WholeApp
import nebrio.screens.parts.ScreensTheme

/**
 * The app's one screen: the screens' [WholeApp], drawn edge to edge (the screens keep clear of the bars,
 * the cut-out and the keyboard themselves), in the app's own fonts, with less motion when the system says so.
 *
 * - **Rotation and folding** don't make it again (`configChanges`): the room is read anew and the panes follow.
 * - **Back** goes to what the look holds open first (a sheet, a menu), then to the core's navigator; when that says
 *   the person is leaving, the app goes to the back. Android 13+'s predictive back shows the screen shrinking as the
 *   person drags.
 * - **Killed and opened again**: the core brings back the screen it was on and every draft ([PhoneSavedState]). No typed
 *   key or sign-in code is kept (AS-5): those live only in the core's screens, which aren't saved.
 * - **What arrives**: the app's own notifications, widget rows and shortcuts open through the arrival the core issued
 *   (CS-29); a pairing link is offered to the core, which asks the person; a share is copied in and the core asks
 *   where it goes (CS-30, CS-31). Nothing else in an intent is read.
 * - **Screenshots** are allowed, but not while a sign-in's code or address is shown ([PhoneSurroundings.hidden]).
 */
class PhoneActivity : ComponentActivity() {
    private lateinit var phone: Phone
    val back = PhoneBack()
    val motion = PhoneMotion()
    private var preview by mutableFloatStateOf(0f)

    override fun onCreate(savedInstanceState: Bundle?) {
        // The look is dark only: light words on the bars, whatever the system's theme.
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        phone = Phone.of(this)
        phone.bridge.attach(this)
        phone.parts.saved.from(savedInstanceState)
        phone.start()
        motion.read(this)
        onBackPressedDispatcher.addCallback(this, backCallback)
        val fonts = AndroidFonts(assets)
        val platform = AtlasPlatform(fonts, motion, PhoneHaptics { window?.decorView }, back)
        setContent {
            val config = LocalConfiguration.current
            val room = roomOf(config)
            val pointing = pointingOf(config)
            val where = remember(room, pointing) { PhoneSurroundings(phone, room, pointing) }
            LaunchedEffect(where) { where.followOwner() }
            ScreensTheme(platform = platform, pointing = pointing) {
                val p = preview
                Box(Modifier.fillMaxSize().graphicsLayer {
                    // Predictive back: the screen shrinks a little and lets go as the person drags.
                    val s = 1f - BackShrinks * p
                    scaleX = s; scaleY = s
                    transformOrigin = TransformOrigin(0.5f, 0.5f)
                    shape = RoundedCornerShape((BackRounds * p).dp)
                    clip = p > 0f
                }) { WholeApp(phone.app, where) }
            }
        }
        if (savedInstanceState == null) handle(intent)
    }

    /** Every touch says whether something of another app lay over the place touched, or over another part of the window; a yes to a link from outside goes by it (CS-16). */
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val welcome = phone.app.home.welcome
        welcome.pressedThrough = event.flags and (MotionEvent.FLAG_WINDOW_IS_OBSCURED or MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED) != 0
        try { return super.dispatchTouchEvent(event) } finally { welcome.pressedThrough = false }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        motion.read(this)
        motion.visible = true
        phone.app.manage.ownUpdate.permissionMayHaveChanged()
        phone.installer.showWaitingQuestion()
    }

    override fun onStart() {
        super.onStart()
        phone.clockAsSet()
        motion.follow(this)
    }

    override fun onStop() {
        motion.visible = false
        motion.unfollow(this)
        super.onStop()
    }

    override fun onDestroy() {
        phone.bridge.detach(this)
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        motion.read(this)
    }

    // ---- Back

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackStarted(backEvent: BackEventCompat) { preview = 0f }
        override fun handleOnBackProgressed(backEvent: BackEventCompat) { preview = if (motion.lessMotion) 0f else backEvent.progress }
        override fun handleOnBackCancelled() { preview = 0f }
        override fun handleOnBackPressed() {
            preview = 0f
            if (!goBack()) moveTaskToBack(true)
        }
    }

    /** One Back: what the look holds open, else the core's navigator. False: the person is leaving the app. */
    fun goBack(): Boolean = back.take() || phone.app.home.nav.back()

    // ---- What arrives

    fun handle(i: Intent?) {
        if (i == null) return
        when (i.action) {
            // The core knows its own arrivals, those of an earlier run too; any other only opens the app.
            ActionArrive -> i.getStringExtra(ExtraArrival)?.let(phone.app::arrive)
            // It carries nothing: where to is what the core's line says now, so another app that sent this would open what the owner sees anyway.
            ActionStanding -> phone.app.home.alerts.openStanding()
            Intent.ACTION_VIEW -> i.dataString?.let { link(it) }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> share(i)
        }
        // Android hands the last intent again to a screen it rebuilds; a plain start in its place asks for nothing.
        setIntent(Intent(this, PhoneActivity::class.java).setAction(Intent.ACTION_MAIN))
    }

    /** Only the app's own link is taken from a VIEW (the https pairing address isn't claimed). */
    private fun link(text: String) {
        val u = Uri.parse(text)
        if (u.scheme == "nebrio" && u.host == "join" && text.length <= MaxLink) phone.app.link(text)
    }

    private fun share(i: Intent) {
        // Who offers it: Android's own account of who started this screen, never what the intent says of itself.
        i.removeExtra(Intent.EXTRA_REFERRER); i.removeExtra(Intent.EXTRA_REFERRER_NAME)
        setIntent(i)
        val offeredBy = referrer?.takeIf { it.scheme == "android-app" }?.host
        val text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(MaxText)
        val uris = LinkedHashSet<Uri>()
        if (i.action == Intent.ACTION_SEND) IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri::class.java)?.let(uris::add)
        else IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri::class.java)?.let(uris::addAll)
        i.clipData?.let { c -> for (k in 0 until c.itemCount) c.getItemAt(k).uri?.let(uris::add) }
        lifecycleScope.launch(kotlinx.coroutines.Dispatchers.IO) {
            val files = uris.take(PhoneSurroundings.MaxPick).map { u -> sharedFile(u, offeredBy) }
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                // A pairing link shared as words is offered as a link (the core asks before anything).
                if (files.isEmpty() && text != null && nebrio.connection.PairingLinks.holdsLink(text)) phone.app.link(text.trim())
                else phone.app.share(text, files)
            }
        }
    }

    /**
     * A shared file as the core judges it (CS-30): its address, its name, whether it is the app's own, and whose it is.
     * It is copied in now, while Android lets the app read it, unless it is the app's own or not a content address.
     */
    private fun sharedFile(u: Uri, offeredBy: String?): SharedFile {
        val own = phone.parts.device.ownFile(u.toString())
        val (name, _) = if (u.scheme == ContentResolver.SCHEME_CONTENT) phone.parts.copies.describe(u) else (u.lastPathSegment ?: "file") to null
        val type = (if (u.scheme == ContentResolver.SCHEME_CONTENT) try { contentResolver.getType(u) } catch (_: Exception) { null } else null) ?: LocalCopies.typeOfName(name)
        if (!own && u.scheme == ContentResolver.SCHEME_CONTENT) phone.parts.copies.keepShared(u)
        return SharedFile(u.toString(), name, type, offeredBy, fromWhom(u))
    }

    /**
     * The app a content address belongs to. The person's own storage (Android's media and downloads, the documents of the
     * phone's storage: a system app's provider) belongs to nobody in particular: null, and then the offering app is
     * what counts.
     */
    private fun fromWhom(u: Uri): String? {
        val authority = u.authority ?: return null
        val p = try { packageManager.resolveContentProvider(authority, 0) } catch (_: Exception) { null } ?: return null
        val system = (p.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
        return if (system && p.packageName != packageName) null else p.packageName
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        phone.parts.saved.into(outState)
    }

    companion object {
        const val ActionArrive = "nebrio.phone.ARRIVE"
        const val ExtraArrival = "arrival"
        const val ActionStanding = "nebrio.phone.STANDING"
        /** At the end of a drag the screen is a twelfth smaller, enough to see that it will go, and its corners about as round as a phone's. */
        private const val BackShrinks = 0.08f
        /** In dp. */
        private const val BackRounds = 24
        const val MaxLink = nebrio.model.common.Limits.PASTED_LINK
        const val MaxText = nebrio.model.common.Limits.MESSAGE_TEXT

        /** The intent of a notification's or widget row's tap: this screen, at the arrival the core issued. */
        fun arrival(context: Context, arrival: String): Intent =
            Intent(context, PhoneActivity::class.java).setAction(ActionArrive)
                .setData(Uri.fromParts("nebrio", "arrive|$arrival", null))
                .putExtra(ExtraArrival, arrival)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        /** A tap on the standing notification: what its first line speaks of. */
        fun standing(context: Context): Intent = Intent(context, PhoneActivity::class.java).setAction(ActionStanding)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        /** Just the app. */
        fun plain(context: Context): Intent = Intent(context, PhoneActivity::class.java).setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** In dp: a list and what was chosen from it each have the width of a small phone. */
        private const val TwoPhones = 2 * 360

        /** In dp: from here on Android calls a window "medium", and a screen as wide as that however it is held is a tablet's or an unfolded phone's. */
        private const val Medium = 600

        /** Side by side where the window has room for a list beside what was chosen; on a large screen, which is held further away, somewhat sooner. */
        fun roomOf(c: Configuration): Room =
            if (c.screenWidthDp >= TwoPhones || minOf(c.screenWidthDp, c.smallestScreenWidthDp) >= Medium) Room.SideBySide else Room.One

        /** A finger, unless the phone has no touch screen (then a mouse or a keyboard). */
        fun pointingOf(c: Configuration): Pointing = if (c.touchscreen == Configuration.TOUCHSCREEN_NOTOUCH) Pointing.Pointer else Pointing.Touch
    }
}
