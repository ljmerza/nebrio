package nebrio.phone

import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.res.Configuration
import android.provider.Settings
import atlas.Pointing
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import nebrio.platform.InstallEnd
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import android.speech.SpeechRecognizer
import org.robolectric.shadows.ShadowSpeechRecognizer as S
import nebrio.screens.Room
import nebrio.testing.eventually
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The code reader, the installer, speaking, the room and pointing, motion, crashes, the surroundings. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PartsTest {
    private val context get() = Kit.context
    @After fun end() = Kit.end()

    private fun luma(text: String, size: Int = 300, inverted: Boolean = false): ByteArray {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size)
        return ByteArray(size * size) { i -> val dark = m.get(i % size, i / size) xor inverted; if (dark) 0 else 255.toByte() }
    }

    @Test fun `a pairing code is read from the camera's brightness, light on dark too, and nothing from noise`() {
        val link = "nebrio://join#speaks=1&proof=00ff&code=NLGCE-M3KXP-ZDUS3-B3YHG-WHK24&at=172.26.3.20:6327&name=attic-box"
        assertEquals(link, CodeReader.read(luma(link), 300, 300))
        assertEquals(link, CodeReader.read(luma(link, inverted = true), 300, 300))
        // With a row stride wider than the picture, as cameras give.
        val padded = ByteArray(320 * 300).also { out -> val l = luma(link); for (r in 0 until 300) System.arraycopy(l, r * 300, out, r * 320, 300) }
        assertEquals(link, CodeReader.read(padded, 300, 300, 320))
        assertNull(CodeReader.read(ByteArray(300 * 300) { (it * 31).toByte() }, 300, 300))
    }

    @Test fun `the installer's answers, sorted for the core`() {
        assertNull("waiting for the person", PhoneInstaller.endOf(PackageInstaller.STATUS_PENDING_USER_ACTION))
        assertEquals(InstallEnd.Installed, PhoneInstaller.endOf(PackageInstaller.STATUS_SUCCESS))
        assertEquals(InstallEnd.Declined, PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE_ABORTED))
        assertEquals(InstallEnd.Failed.Why.OtherSigner, (PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE_CONFLICT) as InstallEnd.Failed).why)
        assertEquals(InstallEnd.Failed.Why.NoRoom, (PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE_STORAGE) as InstallEnd.Failed).why)
        assertEquals(InstallEnd.Failed.Why.Forbidden, (PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE_BLOCKED) as InstallEnd.Failed).why)
        assertEquals(InstallEnd.Failed.Why.NotAnApp, (PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE_INVALID) as InstallEnd.Failed).why)
        assertEquals(InstallEnd.Failed.Why.Other, (PhoneInstaller.endOf(PackageInstaller.STATUS_FAILURE) as InstallEnd.Failed).why)
    }

    @Test fun `CS-49 CS-50 an update the core checked goes to Android's installer, which asks, and how it ended comes back`() = runBlocking {
        val phone = Kit.phone()
        val installer = phone.installer
        assertEquals(context.packageName, installer.applicationId)
        File(phone.parts.folders.blobs, "app-1000100.apk").writeBytes(ByteArray(2048) { it.toByte() })
        assertNull("not an app Android can read", installer.inspect("app-1000100.apk"))
        assertNull(installer.inspect("../files/servers.json"))
        // Robolectric's installer finishes a committed session at once (without Android's question); that the session
        // was made, written and committed is what can be seen here.
        val ending = async(kotlinx.coroutines.Dispatchers.Default) { installer.install("app-1000100.apk") }
        eventually("an ending") { shadowOf(android.os.Looper.getMainLooper()).idle(); ending.isCompleted }
        assertTrue(ending.getCompleted() != InstallEnd.Failed(InstallEnd.Failed.Why.NotAnApp, null))
        assertTrue("nothing left waiting", PhoneInstaller.Waiting.isEmpty())
        // Android's side, as it answers on a phone: first its question (kept until the app is in front), then the end.
        val waiting = kotlinx.coroutines.CompletableDeferred<InstallEnd>()
        PhoneInstaller.Waiting[77] = waiting
        val question = Intent("android.content.pm.action.CONFIRM_INSTALL")
        context.sendBroadcast(Intent(context, InstallReceiver::class.java).putExtra(InstallReceiver.Session, 77)
            .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_PENDING_USER_ACTION).putExtra(Intent.EXTRA_INTENT, question))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals("android.content.pm.action.CONFIRM_INSTALL", PhoneInstaller.Question?.action)
        assertFalse(waiting.isCompleted)
        context.sendBroadcast(Intent(context, InstallReceiver::class.java).putExtra(InstallReceiver.Session, 77)
            .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE_ABORTED))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(InstallEnd.Declined, waiting.getCompleted())
        PhoneInstaller.Waiting.remove(77)
        assertEquals("nothing there: not an app", InstallEnd.Failed(InstallEnd.Failed.Why.NotAnApp, null), installer.install("app-1.apk"))
        PhoneInstaller.Question = null
        installer.openPermissionPage()
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, shadowOf(context).nextStartedActivity.action)
    }

    private fun config(w: Int, h: Int, smallest: Int = minOf(w, h), touch: Boolean = true) = Configuration().apply {
        screenWidthDp = w; screenHeightDp = h; smallestScreenWidthDp = smallest
        orientation = if (w > h) Configuration.ORIENTATION_LANDSCAPE else Configuration.ORIENTATION_PORTRAIT
        touchscreen = if (touch) Configuration.TOUCHSCREEN_FINGER else Configuration.TOUCHSCREEN_NOTOUCH
    }

    @Test fun `one screen upright on a phone, side by side where there is room, folded or not`() {
        assertEquals(Room.One, PhoneActivity.roomOf(config(411, 891)))
        assertEquals("a phone on its side", Room.SideBySide, PhoneActivity.roomOf(config(891, 411)))
        assertEquals("a small phone on its side", Room.One, PhoneActivity.roomOf(config(640, 360)))
        assertEquals("unfolded", Room.SideBySide, PhoneActivity.roomOf(config(673, 841)))
        assertEquals("folded, its outer screen", Room.One, PhoneActivity.roomOf(config(360, 748)))
        assertEquals("a tablet", Room.SideBySide, PhoneActivity.roomOf(config(1280, 800)))
        assertEquals(Pointing.Touch, PhoneActivity.pointingOf(config(411, 891)))
        assertEquals(Pointing.Pointer, PhoneActivity.pointingOf(config(1280, 800, touch = false)))
    }

    @Test fun `less motion when the system says so`() {
        val m = PhoneMotion()
        m.read(context)
        assertFalse(m.lessMotion)
        Settings.Global.putFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        m.read(context)
        assertTrue(m.lessMotion)
        Settings.Global.putFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
    }

    @Test fun `the look's Back, what registered last takes it first`() {
        val back = PhoneBack()
        val took = mutableListOf<String>()
        val a = back.register { took += "sheet" }
        val b = back.register { took += "menu" }
        assertTrue(back.take())
        b.close()
        assertTrue(back.take())
        a.close()
        assertFalse(back.take())
        assertEquals(listOf("menu", "sheet"), took)
    }

    @Test fun `a crash is kept for the debug log, sent nowhere`() {
        val phone = Kit.phone().start()
        phone.failed(IllegalStateException("boom"))
        val c = phone.app.debugLog.crashRecords.value.single()
        assertEquals("IllegalStateException", c.exceptionClass)
        assertTrue(c.frames.isNotEmpty())
        // The core catches every no of the key store itself: one that still got out is a fault, kept like any other.
        phone.failed(nebrio.platform.KeychainLockedException())
        assertEquals(2, phone.app.debugLog.crashRecords.value.size)
    }

    @Test fun `the process keeps a crash too, then lets Android end it as before`() {
        val phone = Kit.phone().start()
        val handler = Thread.getDefaultUncaughtExceptionHandler()!!
        var before: Throwable? = null
        // PhoneProcess chained the handler it found; a test's stand-in for it.
        Thread.setDefaultUncaughtExceptionHandler { _, t -> before = t }
        // Its start again, over the stand-in: it chains to what it found.
        (Kit.context as PhoneProcess).onCreate()
        val ours = Thread.getDefaultUncaughtExceptionHandler()!!
        val boom = RuntimeException("x")
        ours.uncaughtException(Thread.currentThread(), boom)
        assertEquals(boom, before)
        assertEquals("RuntimeException", phone.app.debugLog.crashRecords.value.first().exceptionClass)
        Thread.setDefaultUncaughtExceptionHandler(handler)
    }

    @Test fun `the surroundings, what is copied, what is opened, pictures, and what this phone has`() {
        val phone = Kit.phone()
        val where = PhoneSurroundings(phone, Room.One, Pointing.Touch)
        where.copy("Copy", "nebrio://join#x")
        assertTrue(context.getSystemService(android.content.ClipboardManager::class.java).primaryClip!!.description.extras!!.getBoolean(PhoneClipboard.ExtraIsSensitive))
        assertFalse(where.openOutside("javascript:alert(1)"))
        assertTrue(where.openOutside("https://example.com"))
        assertNotNull(where.page); assertNotNull(where.terminal)
        assertNotNull(where.choosePictures); assertNotNull(where.chooseFiles)
        val png = java.io.ByteArrayOutputStream().also { android.graphics.Bitmap.createBitmap(400, 100, android.graphics.Bitmap.Config.ARGB_8888).compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        val pic = runBlocking { where.picture(png, 200) }!!
        assertEquals(200, pic.width); assertEquals(50, pic.height)
        assertNull(runBlocking { where.picture("nope".toByteArray(), 200) })
        // No camera: no scanning and no photo.
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY, false)
        val bare = PhoneSurroundings(phone, Room.One, Pointing.Touch)
        assertNull(bare.camera); assertNull(bare.takePhoto)
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY, true)
        assertNotNull(PhoneSurroundings(phone, Room.One, Pointing.Touch).camera)
        // Choosing with no screen in front: nothing chosen, nothing asked.
        assertEquals(emptyList<Any>(), runBlocking { where.choosePictures!!() })
    }

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    @Test fun `the microphone is asked for once, a refusal is kept, and what Android's settings say counts`() {
        val pm = shadowOf(context.packageManager)
        pm.setSystemFeature(android.content.pm.PackageManager.FEATURE_MICROPHONE, true)
        val own = Kit.parts().own
        fun mic() = PhoneMicrophone(context, ActivityBridge(), own)
        assertEquals(Microphone.State.Unasked, mic().state.value)
        // No screen in front: nothing could be asked, so nothing was refused for good.
        assertEquals(Microphone.State.Refused, runBlocking { mic().ask() })
        assertEquals(Microphone.State.Unasked, mic().state.value)
        assertNull("no sound without the permission", mic().listen({}, {}))
        own.write("microphone.json", """{"asked":true}""".toByteArray())
        val m = mic()
        assertEquals(Microphone.State.Refused, m.state.value)
        // Allowed in Android's own settings meanwhile.
        shadowOf(context).grantPermissions(android.Manifest.permission.RECORD_AUDIO)
        m.recheck()
        assertEquals(Microphone.State.Granted, m.state.value)
        pm.setSystemFeature(android.content.pm.PackageManager.FEATURE_MICROPHONE, false)
        assertEquals(Microphone.State.None, mic().state.value)
    }

    @Test fun `the phone's own listener puts its phrases together, ends when the person has finished, and learns what it lacks`() {
        val service = android.content.pm.ServiceInfo().apply { packageName = "com.example.speech"; name = "Listener"; exported = true; applicationInfo = android.content.pm.ApplicationInfo().also { it.packageName = packageName } }
        shadowOf(context.packageManager).addOrUpdateService(service)
        shadowOf(context.packageManager).addIntentFilterForService(android.content.ComponentName("com.example.speech", "Listener"), android.content.IntentFilter(android.speech.RecognitionService.SERVICE_INTERFACE))
        S.setIsOnDeviceRecognitionAvailable(false)
        val l = AndroidListener(context)
        assertEquals(PhoneListener.Can.No, l.can(offline = true, language = null))
        assertEquals(PhoneListener.Can.Yes, l.can(offline = false, language = "de"))
        assertFalse("it hears by itself", l.takesSound)
        fun words(t: String) = android.os.Bundle().apply { putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(t)) }
        fun now() = shadowOf(S.getLatestSpeechRecognizer())
        val heard = ArrayList<PhoneListener.Heard>()
        val take = l.listen(false, "de", null) { heard += it }!!
        idle()
        assertEquals("de", now().lastRecognizerIntent.getStringExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE))
        now().triggerOnPartialResults(words("Good")); idle()
        assertEquals(PhoneListener.Heard.Words("Good"), heard.last())
        now().triggerOnResults(words("Good morning")); idle()
        now().triggerOnPartialResults(words("and")); idle()
        assertEquals("the phrase before stays", PhoneListener.Heard.Words("Good morning and"), heard.last())
        take.stop(); idle()
        now().triggerOnResults(words("and more")); idle()
        assertEquals(PhoneListener.Heard.Done("Good morning and more"), heard.last())
        // Silence twice over is an end, too.
        heard.clear()
        l.listen(false, "de", null) { heard += it }; idle()
        now().triggerOnError(SpeechRecognizer.ERROR_SPEECH_TIMEOUT); idle(); assertTrue(heard.isEmpty())
        now().triggerOnError(SpeechRecognizer.ERROR_SPEECH_TIMEOUT); idle()
        assertEquals(listOf(PhoneListener.Heard.Done("")), heard.toList())
        // A language it doesn't have: failed, and not offered for it again; another one still is.
        heard.clear()
        l.listen(false, "la", null) { heard += it }; idle()
        now().triggerOnError(12); idle()
        assertEquals(listOf(PhoneListener.Heard.Failed), heard.toList())
        assertEquals(PhoneListener.Can.NotThisLanguage, l.can(false, "la")); assertEquals(PhoneListener.Can.Yes, l.can(false, "de"))
        // Without the internet only where Android promises the sound stays on the phone.
        S.setIsOnDeviceRecognitionAvailable(true)
        assertEquals(PhoneListener.Can.Yes, l.can(offline = true, language = "de"))
    }

    @Test fun `TS-19 TS-118 the owner is made sure of only where the phone has a lock, and never by words`() {
        val keys = shadowOf(context.getSystemService(android.app.KeyguardManager::class.java))
        keys.setIsDeviceSecure(false)
        org.robolectric.shadow.api.Shadow.extract<org.robolectric.shadows.ShadowBiometricManager>(context.getSystemService(android.hardware.biometrics.BiometricManager::class.java)).setCanAuthenticate(false)
        val o = PhoneOwner(context, ActivityBridge())
        assertFalse(o.can.value)
        assertEquals(nebrio.model.device.OwnerAskedBy.Fingerprint, o.how)
        assertEquals("nobody to make sure of is a no", nebrio.platform.OwnerHand.Answer.No, runBlocking { o.sure("Show the key") })
        keys.setIsDeviceSecure(true); o.recheck()
        assertTrue(o.can.value)
        assertEquals("and so is no screen in front", nebrio.platform.OwnerHand.Answer.No, runBlocking { o.sure("Show the key") })
    }

    @Test fun `its marks stand still while the battery is low or saved, as soon as that begins, and move again on the charger`() {
        fun battery(low: Boolean, plugged: Int = 0) {
            @Suppress("DEPRECATION") context.sendStickyBroadcast(Intent(Intent.ACTION_BATTERY_CHANGED).putExtra(android.os.BatteryManager.EXTRA_BATTERY_LOW, low).putExtra(android.os.BatteryManager.EXTRA_PLUGGED, plugged))
            context.sendBroadcast(Intent(if (plugged != 0) Intent.ACTION_POWER_CONNECTED else if (low) Intent.ACTION_BATTERY_LOW else Intent.ACTION_BATTERY_OKAY)); idle()
        }
        val m = PhoneMotion(); m.read(context); m.follow(context); m.follow(context)
        assertFalse(m.batteryNearEmpty)
        battery(low = true); assertTrue("low", m.batteryNearEmpty)
        battery(low = true, plugged = android.os.BatteryManager.BATTERY_PLUGGED_AC); assertFalse("low, and charging", m.batteryNearEmpty)
        battery(low = false)
        val power = shadowOf(context.getSystemService(android.os.PowerManager::class.java))
        power.setIsPowerSaveMode(true); context.sendBroadcast(Intent(android.os.PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)); idle()
        assertTrue("saving", m.batteryNearEmpty)
        // Not followed once the screen is gone.
        m.unfollow(context); m.unfollow(context); power.setIsPowerSaveMode(false)
        context.sendBroadcast(Intent(android.os.PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)); idle()
        assertTrue(m.batteryNearEmpty)
    }

    @Test fun `CS-50 Android wants to ask about an update while the app is out of sight - it is told that the question is there, and asked on coming back`() {
        val phone = Kit.phone(); val question = Intent("android.content.pm.action.CONFIRM_INSTALL")
        val screen = org.robolectric.Robolectric.buildActivity(PhoneActivity::class.java, Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java)).create().start().resume()
        try {
            // Behind another app: Android would drop it without a word.
            screen.pause().stop(); idle()
            context.sendBroadcast(Intent(context, InstallReceiver::class.java).putExtra(InstallReceiver.Session, 78)
                .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_PENDING_USER_ACTION).putExtra(Intent.EXTRA_INTENT, question)); idle()
            assertTrue(phone.installer.waitingForFront.value); assertNull(shadowOf(screen.get()).nextStartedActivity)
            screen.restart().start().resume(); idle()
            assertEquals(question.action, shadowOf(screen.get()).nextStartedActivity?.action)
            assertFalse(phone.installer.waitingForFront.value)
        } finally { PhoneInstaller.Question = null; PhoneInstaller.WaitsForFront.value = false; screen.pause().stop().destroy() }
    }
}
