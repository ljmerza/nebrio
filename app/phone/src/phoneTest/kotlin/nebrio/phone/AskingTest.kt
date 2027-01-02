package nebrio.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.media.ExifInterface
import android.os.Looper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import nebrio.platform.CameraState
import nebrio.platform.Microphone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** What the app asks of the person through Android, one question at a time: a permission, a picture, a photo. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AskingTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val asking = CoroutineScope(Dispatchers.Main)
    private var screen: ActivityController<PhoneActivity>? = null
    @After fun end() { asking.cancel(); screen?.pause()?.stop()?.destroy(); Kit.end() }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    private fun inFront(): PhoneActivity = Robolectric.buildActivity(PhoneActivity::class.java, Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java)).also { screen = it }.setup().get()
    private fun has(feature: String) = shadowOf(context.packageManager).setSystemFeature(feature, true)
    /** The person answers the question Android shows. */
    private fun PhoneActivity.answer(yes: Boolean) {
        val q = shadowOf(this).lastRequestedPermission
        if (yes) shadowOf(context).grantPermissions(*q.requestedPermissions) else shadowOf(context).denyPermissions(*q.requestedPermissions)
        // Android takes no second question while it holds this one for open.
        org.robolectric.util.ReflectionHelpers.setField(Activity::class.java, this, "mHasCurrentPermissionsRequest", false)
        onRequestPermissionsResult(q.requestCode, q.requestedPermissions, intArrayOf(if (yes) PackageManager.PERMISSION_GRANTED else PackageManager.PERMISSION_DENIED))
        idle()
    }

    @Test fun `with no screen in front nothing is asked, so nothing counts as asked`() {
        has(PackageManager.FEATURE_CAMERA_ANY); has(PackageManager.FEATURE_MICROPHONE)
        val parts = Kit.phone().parts
        shadowOf(context).denyPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        runBlocking {
            assertEquals(CameraState.Refused, parts.camera.ask())
            assertEquals(Microphone.State.Refused, parts.microphone.ask())
            assertFalse(parts.notifications.ask())
        }
        assertEquals(CameraState.Unasked, PhoneCamera(context, parts.bridge, parts.own).state.value)
        assertEquals(Microphone.State.Unasked, PhoneMicrophone(context, parts.bridge, parts.own).state.value)
        assertTrue("notifications can still be asked for", parts.notifications.needAsking)
    }

    @Test fun `the person's no is kept over a new start, and their yes ends it`() {
        has(PackageManager.FEATURE_CAMERA_ANY)
        val parts = Kit.phone().parts; val front = inFront()
        shadowOf(context).denyPermissions(Manifest.permission.CAMERA, Manifest.permission.POST_NOTIFICATIONS)
        val no = asking.async { parts.camera.ask() }; idle(); front.answer(yes = false)
        assertEquals(CameraState.Refused, no.getCompleted())
        assertEquals(CameraState.Refused, PhoneCamera(context, ActivityBridge(), parts.own).state.value)
        val yes = asking.async { parts.camera.ask() }; idle(); front.answer(yes = true)
        assertEquals(CameraState.Granted, yes.getCompleted())
        assertTrue(parts.notifications.needAsking)
        val told = asking.async { parts.notifications.ask() }; idle(); front.answer(yes = false)
        assertFalse(told.getCompleted()); assertFalse("once", parts.notifications.needAsking)
    }

    @Test fun `an answer belongs to the question it was given to, though whoever asked has gone`() {
        val bridge = Kit.phone().parts.bridge; val front = inFront()
        val one = asking.async { bridge.result(Intent("one")) }; idle()
        val first = shadowOf(front).nextStartedActivityForResult
        one.cancel(); idle()
        val two = asking.async { bridge.result(Intent("two")) }; idle()
        assertNull("the first is still on the screen", shadowOf(front).nextStartedActivityForResult)
        shadowOf(front).receiveResult(first.intent, Activity.RESULT_OK, Intent("answer to one")); idle()
        assertFalse(two.isCompleted)
        shadowOf(front).receiveResult(shadowOf(front).nextStartedActivityForResult.intent, Activity.RESULT_OK, Intent("answer to two")); idle()
        assertEquals("answer to two", two.getCompleted().data?.action)
    }

    @Test fun `a screen that goes answers no to what was asked from it`() {
        val bridge = Kit.phone().parts.bridge; inFront()
        val asked = asking.async { bridge.result(Intent("one")) }; idle()
        screen!!.pause().stop().destroy(); screen = null; idle()
        assertEquals(Activity.RESULT_CANCELED, asked.getCompleted().resultCode)
    }

    @Test fun `a photo just taken is named as a picture`() {
        val parts = Kit.parts()
        val shot = File(parts.folders.shots, "shot-1.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val kept = parts.copies.keepShot(shot)!!
        assertTrue(kept.name, kept.name.endsWith(".jpg")); assertFalse(shot.exists())
    }

    private class Later<T> : java.util.concurrent.CompletableFuture<T>(), com.google.common.util.concurrent.ListenableFuture<T> {
        override fun addListener(listener: Runnable, executor: java.util.concurrent.Executor) { whenComplete { _, _ -> executor.execute(listener) } }
    }

    @Test fun `a camera that comes after its page has gone isn't switched on`() {
        val got = mutableListOf<String>()
        fun wait(l: Later<String>) = Awaited(l, { it.run() }, { got += it }, { got += "broken" })
        Later<String>().also { wait(it); it.complete("camera") }; assertEquals(listOf("camera"), got); got.clear()
        Later<String>().also { wait(it); it.completeExceptionally(IllegalStateException()) }; assertEquals(listOf("broken"), got); got.clear()
        for (end in listOf<(Later<String>) -> Unit>({ it.complete("camera") }, { it.completeExceptionally(IllegalStateException()) })) Later<String>().also { wait(it).close(); end(it) }
        assertEquals(emptyList<String>(), got)
    }

    /** A picture with its left half red and its right half blue, which its camera says to turn as [turn] says. */
    private fun halves(turn: Int): ByteArray {
        val b = Bitmap.createBitmap(80, 40, Bitmap.Config.ARGB_8888).apply { for (x in 0 until 80) for (y in 0 until 40) setPixel(x, y, if (x < 40) Color.RED else Color.BLUE) }
        val f = File(context.cacheDir, "halves-$turn.jpg"); f.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 100, it) }
        ExifInterface(f.path).apply { setAttribute(ExifInterface.TAG_ORIENTATION, turn.toString()); saveAttributes() }
        return f.readBytes()
    }
    private fun Bitmap.redAt(x: Int, y: Int) = getPixel(x, y).let { Color.red(it) > Color.blue(it) }

    @Test fun `a picture is seen as its camera held it, in a session and in what is sent`() {
        // The eight ways of the EXIF standard, by where the red half comes to lie.
        val red = mapOf(ExifInterface.ORIENTATION_NORMAL to "left", ExifInterface.ORIENTATION_FLIP_HORIZONTAL to "right", ExifInterface.ORIENTATION_ROTATE_180 to "right", ExifInterface.ORIENTATION_FLIP_VERTICAL to "left",
            ExifInterface.ORIENTATION_TRANSPOSE to "top", ExifInterface.ORIENTATION_ROTATE_90 to "top", ExifInterface.ORIENTATION_TRANSVERSE to "bottom", ExifInterface.ORIENTATION_ROTATE_270 to "bottom")
        for ((turn, side) in red) {
            val sent = Pictures.toSend(halves(turn), 40)!!.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }
            for ((where, b) in listOf("seen" to Pictures.read(halves(turn), 40)!!, "sent" to sent)) {
                val wide = side == "left" || side == "right"
                assertEquals("$where, turned by $turn", if (wide) 40 to 20 else 20 to 40, b.width to b.height)
                val (x, y) = when (side) { "left" -> 5 to 10; "right" -> 35 to 10; "top" -> 10 to 5; else -> 10 to 35 }
                assertTrue("$where, turned by $turn: red is at the $side", b.redAt(x, y)); assertFalse(b.redAt(b.width - 1 - x, b.height - 1 - y))
            }
        }
    }

    @Test fun `a picture cut off on its way is still shown as far as it came`() {
        val whole = Bitmap.createBitmap(400, 400, Bitmap.Config.ARGB_8888).apply { for (x in 0 until 400) for (y in 0 until 400) setPixel(x, y, Color.rgb(x * 7 and 255, y * 5 and 255, 90)) }
        val bytes = java.io.ByteArrayOutputStream().also { whole.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
        assertEquals(400, Pictures.read(bytes.copyOf(bytes.size / 2), 400)?.width)
        assertNull(Pictures.read("no picture".toByteArray(), 400))
    }
}
